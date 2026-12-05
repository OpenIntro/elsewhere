/**
 * The interactable resolver chain (cycle 04, Brief HD): world data first, then
 * the single legacy slot (`registerInteractableResolver`, which building uses
 * unchanged for built seats), then every added resolver in the order it was
 * added.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { INTERACTABLES, addInteractableResolver, getInteractable, registerInteractableResolver, type Interactable } from '../src/index.js';

const thing = (id: string, name: string): Interactable => ({ id, kind: 'inspect', name, locationId: 'town_square', position: { x: 0, z: 0 }, yaw: 0, prompt: 'Look', synced: false, title: name, text: name });
const by = (prefix: string, name: string) => (id: string) => (id.startsWith(prefix) ? thing(id, name) : undefined);

const cleanups: (() => void)[] = [];
const add = (fn: (id: string) => Interactable | undefined) => {
  const off = addInteractableResolver(fn);
  cleanups.push(off);
  return off;
};
afterEach(() => {
  for (const off of cleanups.splice(0)) off();
  registerInteractableResolver(null);
});

describe('interactable resolver chain', () => {
  it('two added resolvers both resolve', () => {
    add(by('a:', 'A'));
    add(by('b:', 'B'));
    expect(getInteractable('a:1')?.name).toBe('A');
    expect(getInteractable('b:1')?.name).toBe('B');
    expect(getInteractable('c:1')).toBeUndefined();
  });

  it('unregistering one keeps the other (and unregistering twice is harmless)', () => {
    const offA = add(by('a:', 'A'));
    add(by('b:', 'B'));
    offA();
    offA();
    expect(getInteractable('a:1')).toBeUndefined();
    expect(getInteractable('b:1')?.name).toBe('B');
  });

  it('the legacy slot is consulted first and replaced on re-register', () => {
    add(by('x:', 'chain'));
    registerInteractableResolver(by('x:', 'legacy 1'));
    expect(getInteractable('x:1')?.name).toBe('legacy 1');
    registerInteractableResolver(by('x:', 'legacy 2'));
    expect(getInteractable('x:1')?.name).toBe('legacy 2');
    // A legacy slot that does not know the id falls through to the chain.
    registerInteractableResolver(by('y:', 'legacy y'));
    expect(getInteractable('x:1')?.name).toBe('chain');
    expect(getInteractable('y:1')?.name).toBe('legacy y');
    registerInteractableResolver(null);
    expect(getInteractable('y:1')).toBeUndefined();
    expect(getInteractable('x:1')?.name).toBe('chain');
  });

  it('the order is deterministic: world data, legacy, then the chain in the order added', () => {
    const offFirst = add(by('z:', 'first'));
    add(by('z:', 'second'));
    for (let i = 0; i < 5; i++) expect(getInteractable('z:1')?.name).toBe('first');
    offFirst();
    expect(getInteractable('z:1')?.name).toBe('second');
    add(by('z:', 'first again'));
    expect(getInteractable('z:1')?.name).toBe('second');
    // World data can never be shadowed.
    const fixed = INTERACTABLES[0]!;
    registerInteractableResolver((id) => thing(id, 'legacy everything'));
    add((id) => thing(id, 'chain everything'));
    expect(getInteractable(fixed.id)).toBe(fixed);
  });
});
