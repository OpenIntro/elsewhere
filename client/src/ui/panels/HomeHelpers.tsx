/**
 * Help build my home, stage 1 (client side of server/src/homes/helpers.ts; the rules are shared/src/helpers.ts).
 *
 *  - State: S2C.homeHelpers (your helpers, the homes you help with, invitations waiting for you) and
 *    S2C.homeHelperResult, kept in `useHelpersStore` (installed from build/sync.ts).
 *  - `helpingRooms()`: the homes you help with as validatePlacement needs them (the owner-only room
 *    from the homes list), so the ghost previews exactly what the server will accept.
 *  - <HomeHelpersSection/>: the Home panel section — invite someone standing near you, your helpers
 *    (Remove), the homes you help with (Stop helping) and invitations (Accept / Decline).
 *  - The invite toast: Accept / Decline on any screen (its own small root, above the HUD).
 * The server decides everything; nothing here grants anything.
 */
import { useEffect, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { create } from 'zustand';
import { C2S, CONFIG, S2C, type HelperHome, type HomeHelperPayload, type HomeHelperResultPayload, type HomeHelpersPayload } from '@elsewhere/shared';
import { useHomesStore } from '../../build/homes.js';
import { net, registerDebugSection } from '../../net/index.js';
import { runtime } from '../../state/runtime.js';
import { useGameStore } from '../../state/gameStore.js';

export interface HelpersUiState extends HomeHelpersPayload {
  synced: boolean;
  result: (HomeHelperResultPayload & { at: number }) | null;
  pending: number;
  /** Invitations (owner ids) this player closed the toast of (the Home panel still lists them). */
  dismissed: string[];
  set(patch: Partial<HelpersUiState>): void;
}

export const useHelpersStore = create<HelpersUiState>((set) => ({
  helpers: [],
  helping: [],
  invites: [],
  max: CONFIG.helpers.maxPerHome,
  synced: false,
  result: null,
  pending: 0,
  dismissed: [],
  set: (patch) => set(patch),
}));

function send(payload: HomeHelperPayload): boolean {
  const ok = net.send(C2S.homeHelper, payload);
  if (ok) {
    const st = useHelpersStore.getState();
    st.set({ pending: st.pending + 1, result: null });
  }
  return ok;
}

export const helperActions = {
  /** Invite a player standing near you (their session id). */
  invite: (sessionId: string) => send({ action: 'invite', target: sessionId }),
  accept: (ownerId: string) => send({ action: 'accept', profileId: ownerId }),
  decline: (ownerId: string) => send({ action: 'decline', profileId: ownerId }),
  uninvite: (helperId: string) => send({ action: 'uninvite', profileId: helperId }),
  leave: (ownerId: string) => send({ action: 'leave', profileId: ownerId }),
  list: () => send({ action: 'list' }),
};

/** The homes the local player helps with (accepted, the owner has a home): validatePlacement's `helping`. */
export function helpingRooms(): HelperHome[] {
  const homes = useHomesStore.getState().homes;
  const out: HelperHome[] = [];
  for (const h of useHelpersStore.getState().helping) {
    const home = homes[h.ownerId];
    if (home) out.push({ ownerId: h.ownerId, room: { ...home.rect } });
  }
  return out;
}

/** The display name of a profile the helper state knows (owners you help, your helpers). */
export function helperNameOf(profileId: string): string | null {
  const st = useHelpersStore.getState();
  return st.helping.find((h) => h.ownerId === profileId)?.ownerName ?? st.helpers.find((h) => h.profileId === profileId)?.name ?? useHomesStore.getState().homes[profileId]?.ownerName ?? null;
}

/** Players near you (client positions; the server checks its own) who are not already invited. */
function nearbyPlayers(): { sessionId: string; profileId: string; name: string }[] {
  const g = useGameStore.getState();
  const lp = runtime.localPlayer;
  const taken = new Set(useHelpersStore.getState().helpers.map((h) => h.profileId));
  const r = CONFIG.chat.proximityRadius - 1;
  const out: { sessionId: string; profileId: string; name: string; d: number }[] = [];
  for (const p of Object.values(g.players)) {
    if (p.isLocal || p.id === g.sessionId || taken.has(p.profileId) || p.profileId === g.profile?.profileId) continue;
    const rp = runtime.remotes.get(p.id)?.render;
    if (!rp || !lp.ready) continue;
    const d = Math.hypot(rp.x - lp.x, rp.z - lp.z);
    if (d <= r) out.push({ sessionId: p.id, profileId: p.profileId, name: p.name, d });
  }
  return out.sort((a, b) => a.d - b.d).slice(0, 6);
}

function Result() {
  const result = useHelpersStore((s) => s.result);
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setTimeout(() => tick((n) => n + 1), 8100);
    return () => clearTimeout(t);
  }, [result]);
  if (!result || Date.now() - result.at > 8000 || result.action === 'list' || !result.text) return null;
  return (
    <p className="muted small" role="status" data-testid="helpers-result" data-ok={result.ok ? 'yes' : 'no'} style={{ margin: 0 }}>
      {result.text}
    </p>
  );
}

/** The Home panel section. `hasHome`: the local player has a home (only owners invite). */
export function HomeHelpersSection({ hasHome }: { hasHome: boolean }) {
  const helpers = useHelpersStore((s) => s.helpers);
  const helping = useHelpersStore((s) => s.helping);
  const invites = useHelpersStore((s) => s.invites);
  const max = useHelpersStore((s) => s.max);
  const pending = useHelpersStore((s) => s.pending > 0);
  const [, refresh] = useState(0);
  // Who is nearby changes as people walk: refresh the list while the panel is open.
  useEffect(() => {
    const t = setInterval(() => refresh((n) => n + 1), 1500);
    return () => clearInterval(t);
  }, []);
  const near = hasHome && helpers.length < max ? nearbyPlayers() : [];
  if (!hasHome && !helping.length && !invites.length) return null;
  return (
    <section className="section home-helpers" data-testid="home-helpers">
      <h3 className="section__title">Helpers</h3>
      {invites.map((i) => (
        <div key={i.ownerId} className="home-helpers__row" data-testid="helper-invite" data-owner={i.ownerId} style={rowStyle}>
          <span style={{ flex: 1, minWidth: 0 }}>{i.ownerName || 'Someone'} invites you to help build their home.</span>
          <button type="button" className="btn btn--primary btn--sm" disabled={pending} onClick={() => helperActions.accept(i.ownerId)} data-testid="helper-accept">
            Accept
          </button>
          <button type="button" className="btn btn--ghost btn--sm" disabled={pending} onClick={() => helperActions.decline(i.ownerId)} data-testid="helper-decline">
            Decline
          </button>
        </div>
      ))}
      {helping.map((h) => (
        <div key={h.ownerId} className="home-helpers__row" data-testid="helper-helping" data-owner={h.ownerId} style={rowStyle}>
          <span style={{ flex: 1, minWidth: 0 }}>You help build {h.ownerName || 'someone'}’s home.</span>
          <button type="button" className="btn btn--ghost btn--sm" disabled={pending} onClick={() => helperActions.leave(h.ownerId)} data-testid="helper-leave">
            Stop helping
          </button>
        </div>
      ))}
      {hasHome ? (
        <>
          <p className="muted small" style={{ margin: 0 }}>
            Helpers can add furniture, things on your walls and tables, and upper storeys on your walls — not roofs, and nothing on the ground floor of a house on a stone foundation. You can remove anything they add for you, always.
          </p>
          {helpers.length ? (
            <ul className="home-helpers__list" data-testid="helper-list" style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 6 }}>
              {helpers.map((h) => (
                <li key={h.profileId} style={rowStyle} data-testid="helper-entry" data-status={h.status} data-profile={h.profileId}>
                  <span style={{ flex: 1, minWidth: 0 }}>
                    <strong>{h.name || 'Someone'}</strong> <span className="muted small">{h.status === 'helping' ? '· helping' : '· invited'}</span>
                  </span>
                  <button type="button" className="btn btn--ghost btn--sm" disabled={pending} onClick={() => helperActions.uninvite(h.profileId)} data-testid="helper-remove">
                    {h.status === 'helping' ? 'Remove' : 'Withdraw'}
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
          {helpers.length >= max ? (
            <p className="muted small" style={{ margin: 0 }}>
              {max} helpers is the most a home can have.
            </p>
          ) : near.length ? (
            <div data-testid="helper-nearby" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <span className="muted small">Invite someone near you</span>
              {near.map((p) => (
                <div key={p.sessionId} style={rowStyle}>
                  <span style={{ flex: 1, minWidth: 0 }}>{p.name}</span>
                  <button type="button" className="btn btn--primary btn--sm" disabled={pending} onClick={() => helperActions.invite(p.sessionId)} data-testid="helper-invite-btn" data-session={p.sessionId}>
                    Invite
                  </button>
                </div>
              ))}
            </div>
          ) : (
            <p className="muted small" style={{ margin: 0 }} data-testid="helper-nobody">
              Stand near someone to invite them to help.
            </p>
          )}
        </>
      ) : null}
      <Result />
    </section>
  );
}

const rowStyle = { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' } as const;

/** The invite toast: the newest invitation not dismissed, with Accept / Decline. */
function InviteToast() {
  const invites = useHelpersStore((s) => s.invites);
  const dismissed = useHelpersStore((s) => s.dismissed);
  const pending = useHelpersStore((s) => s.pending > 0);
  const inv = [...invites].reverse().find((i) => !dismissed.includes(i.ownerId));
  if (!inv) return null;
  const close = () => {
    const st = useHelpersStore.getState();
    st.set({ dismissed: [...st.dismissed, inv.ownerId] });
  };
  return (
    <div className="toast toast--info" role="alert" data-testid="helper-invite-toast" data-owner={inv.ownerId} style={{ pointerEvents: 'auto', alignItems: 'center', flexWrap: 'wrap' }}>
      <div className="toast__body" style={{ flex: '1 1 180px' }}>
        <p className="toast__text">{inv.ownerName || 'Someone'} invites you to help build their home.</p>
        <p className="toast__detail">You could add furniture, things on the walls and upper storeys.</p>
      </div>
      <button
        type="button"
        className="btn btn--primary btn--sm"
        disabled={pending}
        onClick={() => {
          helperActions.accept(inv.ownerId);
          close();
        }}
        data-testid="helper-toast-accept"
      >
        Accept
      </button>
      <button
        type="button"
        className="btn btn--ghost btn--sm"
        disabled={pending}
        onClick={() => {
          helperActions.decline(inv.ownerId);
          close();
        }}
        data-testid="helper-toast-decline"
      >
        Decline
      </button>
    </div>
  );
}

let toastRoot: Root | null = null;
function mountInviteToast(): void {
  if (toastRoot || typeof document === 'undefined') return;
  const el = document.createElement('div');
  el.className = 'helper-invite-host';
  el.setAttribute('data-testid', 'helper-invite-host');
  Object.assign(el.style, { position: 'fixed', left: '50%', transform: 'translateX(-50%)', bottom: 'calc(env(safe-area-inset-bottom, 0px) + 132px)', width: 'min(460px, calc(100vw - 32px))', zIndex: '60', pointerEvents: 'none', display: 'flex', justifyContent: 'center' });
  document.body.appendChild(el);
  toastRoot = createRoot(el);
  toastRoot.render(<InviteToast />);
}

const stats = { states: 0, results: { ok: 0, refused: 0 } };

/** Net handlers + debug section (called from build/sync.ts installBuildSync). Returns an uninstall. */
export function installHomeHelpers(): () => void {
  const offs = [
    net.onLifecycle((e) => {
      if (e === 'joined') useHelpersStore.getState().set({ helpers: [], helping: [], invites: [], synced: false, pending: 0 });
    }),
    net.on(S2C.homeHelpers, (s) => {
      stats.states++;
      const st = useHelpersStore.getState();
      st.set({ helpers: s.helpers, helping: s.helping, invites: s.invites, max: s.max, synced: true, dismissed: st.dismissed.filter((id) => s.invites.some((i) => i.ownerId === id)) });
      if (s.invites.length) mountInviteToast();
    }),
    net.on(S2C.homeHelperResult, (r) => {
      if (r.ok) stats.results.ok++;
      else stats.results.refused++;
      const st = useHelpersStore.getState();
      st.set({ result: { ...r, at: Date.now() }, pending: Math.max(0, st.pending - 1) });
    }),
  ];
  registerDebugSection('helpers', () => {
    const s = useHelpersStore.getState();
    return { me: useGameStore.getState().profile?.profileId ?? '', synced: s.synced, helpers: s.helpers, helping: s.helping, invites: s.invites, max: s.max, result: s.result, rooms: helpingRooms(), stats: { ...stats, results: { ...stats.results } } };
  });
  return () => {
    for (const off of offs) off();
  };
}
