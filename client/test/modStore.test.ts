/**
 * Brief MO: the client moderator store (client/src/net/moderation.ts) — S2C wiring, reset on a fresh join,
 * dropping the private lists when the Moderation section closes, the counts-only snapshot and the two-tap
 * confirmation state machine.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { S2C, type ModReportsPayload } from '@elsewhere/shared';
import { net } from '../src/net/connection.js';
import { CONFIRM_IDLE, CONFIRM_WINDOW_MS, applyResult, closeModeration, confirmStep, isArmed, modActions, modSnapshot, useModStore } from '../src/net/moderation.js';

const emit = (type: string, p: unknown) => (net as unknown as { events: { emit(t: string, p: unknown): void } }).events.emit(type, p);
const lifecycle = (e: string) => (net as unknown as { emitLifecycle(e: string): void }).emitLifecycle(e);

const LISTS: ModReportsPayload = {
  reports: [
    { id: 'rep_1', ts: 1, reason: 'spam', targetProfileId: 'g_b', targetName: 'Birch', reporterName: 'Cedar', details: 'flooding', evidence: ['[t] (proximity) Birch <g_b>: buy now'] },
    { id: 'rep_2', ts: 2, reason: 'other', targetProfileId: 'g_d', targetName: 'Dune', reporterName: 'Cedar', details: '', evidence: [] },
  ],
  sanctions: [{ id: 'san_1', profileId: 'g_b', name: 'Birch', kind: 'chat_mute', reason: 'moderator action', createdAt: 1, expiresAt: 2, createdBy: 'mod:g_a' }],
};

afterEach(() => lifecycle('joined'));

describe('moderator store', () => {
  it('becomes a moderator only from S2C.modStatus; lists are taken only by a moderator', () => {
    expect(useModStore.getState().moderator).toBe(false);
    emit(S2C.modReports, LISTS);
    expect(useModStore.getState().reports).toBeNull();
    emit(S2C.modStatus, { moderator: false });
    expect(useModStore.getState().moderator).toBe(false);
    emit(S2C.modStatus, { moderator: true });
    expect(useModStore.getState().moderator).toBe(true);
    emit(S2C.modReports, LISTS);
    expect(useModStore.getState().reports?.length).toBe(2);
    expect(useModStore.getState().sanctions?.length).toBe(1);
  });

  it('resets everything on a fresh join (not on a resume)', () => {
    emit(S2C.modStatus, { moderator: true });
    emit(S2C.modReports, LISTS);
    lifecycle('resumed');
    expect(useModStore.getState().moderator).toBe(true);
    expect(useModStore.getState().reports?.length).toBe(2);
    lifecycle('joined');
    expect(useModStore.getState()).toMatchObject({ moderator: false, reports: null, sanctions: null, result: null, pending: 0, inflight: [] });
  });

  it('drops reports and sanctions when the Moderation section closes; the snapshot has counts only', () => {
    emit(S2C.modStatus, { moderator: true });
    emit(S2C.modReports, LISTS);
    const snap = modSnapshot();
    expect(snap).toEqual({ moderator: true, reports: 2, sanctions: 1, pending: 0, last: null });
    expect(JSON.stringify(snap)).not.toContain('flooding');
    closeModeration();
    expect(useModStore.getState().reports).toBeNull();
    expect(useModStore.getState().sanctions).toBeNull();
    expect(useModStore.getState().moderator).toBe(true);
  });

  it('a result drops the report it closed / the sanction it lifted; refusals keep them', () => {
    emit(S2C.modStatus, { moderator: true });
    emit(S2C.modReports, LISTS);
    useModStore.setState({ pending: 2, inflight: [{ action: 'resolveReport', id: 'rep_1' }, { action: 'lift', id: 'san_1' }] });
    applyResult({ action: 'lift', ok: false, reason: 'not_found', text: 'That sanction is no longer active.' });
    expect(useModStore.getState().sanctions?.length).toBe(1);
    applyResult({ action: 'resolveReport', ok: true, text: 'Report closed.' });
    expect(useModStore.getState().reports?.map((r) => r.id)).toEqual(['rep_2']);
    expect(useModStore.getState().pending).toBe(0);
    expect(useModStore.getState().result).toMatchObject({ action: 'resolveReport', ok: true });
  });

  it('sends nothing unless the server said moderator (a convenience, not a permission)', () => {
    expect(modActions.kick('g_b')).toBe(false);
    expect(modActions.listReports()).toBe(false);
    expect(useModStore.getState().pending).toBe(0);
  });
});

describe('two-tap confirmation', () => {
  it('arms on the first tap, fires on the second tap of the same action within the window', () => {
    let r = confirmStep(CONFIRM_IDLE, { type: 'tap', key: 'ban', now: 1000 });
    expect(r).toEqual({ state: { armed: 'ban', at: 1000 }, fire: null });
    expect(isArmed(r.state, 'ban', 1500)).toBe(true);
    r = confirmStep(r.state, { type: 'tap', key: 'ban', now: 2000 });
    expect(r).toEqual({ state: CONFIRM_IDLE, fire: 'ban' });
  });
  it('another action re-arms instead of firing; cancel and the window passing disarm', () => {
    let r = confirmStep(CONFIRM_IDLE, { type: 'tap', key: 'mute60', now: 0 });
    r = confirmStep(r.state, { type: 'tap', key: 'kick', now: 100 });
    expect(r).toEqual({ state: { armed: 'kick', at: 100 }, fire: null });
    r = confirmStep(r.state, { type: 'cancel' });
    expect(r).toEqual({ state: CONFIRM_IDLE, fire: null });
    r = confirmStep(CONFIRM_IDLE, { type: 'tap', key: 'kick', now: 0 });
    expect(isArmed(r.state, 'kick', CONFIRM_WINDOW_MS + 1)).toBe(false);
    r = confirmStep(r.state, { type: 'tap', key: 'kick', now: CONFIRM_WINDOW_MS + 1 });
    expect(r.fire).toBeNull();
    expect(r.state.armed).toBe('kick');
  });
});
