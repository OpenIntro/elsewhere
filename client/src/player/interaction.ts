/**
 * Interaction targeting + actions.
 *  - updateTargeting(): nearest eligible interactable within its radius, with
 *    a facing bias (things in front of you win), or — if closer/only — a
 *    nearby remote PLAYER. Writes ui.prompt / ui.playerPrompt (never both)
 *    and `target` (read by the in-world TargetIndicator).
 *  - E / HUD prompt / touch button → interact with the target (or open the
 *    player menu); Space → contextual (Brief JP: stand up if seated, else jump;
 *    no jump while building or with PLAYER_JUMP off); G → wave; Esc → close
 *    menu/panel › cancel path › recenter camera; Enter → open chat.
 *  - interact results → panels / gentle notices; seats are handled by the
 *    synced `seat` field (LocalPlayer snaps smoothly into the seat pose).
 * The server re-validates range; this is UX only.
 * Brief LD: built ladders are targetable from both their levels — "Climb up" at the bottom spot on the
 * ladder's own level, "Climb down" at the top spot one level up (`ladderInteractable`).
 * Brief YT: the wild snow yeti is a third candidate after things and players (`YETI_SCORE_BONUS`, so they win):
 * within `YETI_TARGET_RADIUS`, both outdoors on the ground, while its server pose is up → "Wave · Snow yeti".
 */
import {
  PIECE_INTERACT_PREFIX,
  pieceIdOfInteract,
  CONFIG,
  INTERACTABLES,
  S2C,
  getInteractable,
  getStation,
  groundHeight,
  isSeatInteractable,
  sameSpace,
  addInteractableResolver,
  ladderInteractable,
  snowOutdoors,
  YETI_LABEL,
  type Interactable,
} from '@elsewhere/shared';
import { yetiActions, yetiTargetable, yetiWaveWait } from '../net/yeti.js';
import { actions, net } from '../net/index.js';
import { useGameStore } from '../state/gameStore.js';
import { runtime } from '../state/runtime.js';
import { useUiStore } from '../state/uiStore.js';
import { cameraControls, useCameraStore } from './camera.js';
import { onAction } from './input.js';
import { interactErrorNotice } from './interactionMessages.js';
import { extraInteractables } from './extraInteractables.js';
import { addExtraInteractables } from './extraInteractables.js';
import { cancelPath, hasPath, walkToInteract } from './navigation.js';
import { jumpEnabled, requestJump } from './jumpState.js';
import { pieces, useBuildStore } from '../build/store.js';
import { levelStandHeight, upstairsEnabled } from '../build/stairsState.js';

/**
 * Brief ST: the level a target is on — a built seat its piece's level, everything else the ground.
 * Brief LD: a ladder is on both its levels: the one you are on when that is its level or the one above.
 */
export function interactableLevel(id: string): number {
  if (!id.startsWith(PIECE_INTERACT_PREFIX)) return 0;
  const p = pieces.index.get(pieceIdOfInteract(id) ?? '');
  if (p?.kind === 'ladder') {
    const mine = runtime.localPlayer.level ?? 0;
    return mine === p.level || mine === p.level + 1 ? mine : p.level;
  }
  return p?.level ?? 0;
}

/** Brief LD: a built ladder as seen from the level you are on (null: not a ladder, another level, or upstairs off). */
export function ladderTarget(id: string): Interactable | null {
  if (!upstairsEnabled() || !id.startsWith(PIECE_INTERACT_PREFIX)) return null;
  const p = pieces.index.get(pieceIdOfInteract(id) ?? '');
  return p?.kind === 'ladder' ? ladderInteractable(pieces.index, p, runtime.localPlayer.level ?? 0) : null;
}

/** Brief LD: the ladders near (x, z), each as seen from your level (targeting and click picking consult them). */
export function laddersNear(x: number, z: number, r: number): Interactable[] {
  const out: Interactable[] = [];
  if (!upstairsEnabled()) return out;
  const level = runtime.localPlayer.level ?? 0;
  for (const p of pieces.index.query({ minX: x - r, maxX: x + r, minZ: z - r, maxZ: z + r }, 3)) {
    if (p.kind !== 'ladder') continue;
    const it = ladderInteractable(pieces.index, p, level);
    if (it) out.push(it);
  }
  return out;
}

/** Where a target's marker / pick anchor stands: a ladder's spot on its storey, a built seat's on its piece's storey, else the ground. */
export function interactableAnchorY(it: Interactable): number {
  if (it.kind === 'ladder') return levelStandHeight(it.position.x, it.position.z, it.level);
  const level = it.id.startsWith(PIECE_INTERACT_PREFIX) ? (pieces.index.get(pieceIdOfInteract(it.id) ?? '')?.level ?? 0) : 0;
  return level > 0 ? levelStandHeight(it.position.x, it.position.z, level) : groundHeight(it.position.x, it.position.z);
}

/** Players closer than this can be targeted. */
export const PLAYER_TARGET_RADIUS = 2.2;
/** 0 = pure distance, 1 = strongly prefer what you face. */
const FACING_BIAS = 0.45;
/** Players' score handicap (things win next to a friend). */
export const PLAYER_SCORE_BONUS = 0.5;
/** Brief YT: the yeti's score handicap (things and people win) and its targeting range. */
export const YETI_SCORE_BONUS = 0.8;
export const YETI_TARGET_RADIUS = 10;
/** Brief YT: the prompt's interactable id for the yeti (never a real interactable or a player id). */
export const YETI_TARGET_ID = 'yeti';
/** The prompt's label while a wave would not be sent yet. */
export const YETI_NOT_YET = 'Not yet';

/** Pure: a candidate's score (lower wins): distance with a facing bias plus its kind's handicap. */
export function targetScore(d: number, facing: number, bonus = 0): number {
  return d * (1 - FACING_BIAS * facing) + bonus;
}

/** Pure (Brief YT): which candidate wins — on equal scores a thing beats a player beats the yeti. */
export function chooseTarget(itScore: number, playerScore: number, yetiScore: number): 'interactable' | 'player' | 'yeti' | 'none' {
  if (itScore < Infinity && itScore <= playerScore && itScore <= yetiScore) return 'interactable';
  if (playerScore < Infinity && playerScore <= yetiScore) return 'player';
  if (yetiScore < Infinity) return 'yeti';
  return 'none';
}

export interface TargetState {
  kind: 'none' | 'interactable' | 'player';
  id: string;
  x: number;
  y: number;
  z: number;
  /** Visual height of the marker above the target's ground. */
  height: number;
}
export const target: TargetState = { kind: 'none', id: '', x: 0, y: 0, z: 0, height: 0 };

function eligible(it: Interactable): boolean {
  // Brief ST: only things on your own level (the server refuses the rest).
  if (interactableLevel(it.id) !== (runtime.localPlayer.level ?? 0)) return false;
  const obj = useGameStore.getState().objects[it.id];
  if (it.kind === 'pickup' && obj && (!obj.active || obj.holder)) return false;
  // Keepers can be talked to only while on duty (their building is open).
  if (it.kind === 'keeper' && !useGameStore.getState().keepers[it.keeperId]?.present) return false;
  if (isSeatInteractable(it) && obj) {
    const full = (1 << it.seats.length) - 1;
    if ((obj.value & full) === full) return false;
  }
  // Built seats keep no object state: they are full when every seat is someone's synced `seat`.
  if (isSeatInteractable(it) && !obj && it.id.startsWith('bp:')) {
    let taken = 0;
    for (const p of Object.values(useGameStore.getState().players)) if (p.seat.startsWith(`${it.id}#`)) taken++;
    if (taken >= it.seats.length) return false;
  }
  return true;
}

/** Nearest eligible interactable with facing bias (null if none in range). */
export function findTarget(x: number, z: number, yaw = runtime.localPlayer.rot): Interactable | null {
  let best: Interactable | null = null;
  let bestScore = Infinity;
  const fx = Math.sin(yaw);
  const fz = Math.cos(yaw);
  const extra = extraInteractables(x, z, 4);
  for (const it of extra.length ? [...INTERACTABLES, ...extra] : INTERACTABLES) {
    const r = it.radius ?? CONFIG.interaction.radius;
    const dx = it.position.x - x;
    const dz = it.position.z - z;
    const d2 = dx * dx + dz * dz;
    if (d2 > r * r) continue;
    // No using things through walls (the server enforces the same rule).
    if (!sameSpace({ x, z }, it.position, it.kind === 'door')) continue;
    const d = Math.sqrt(d2);
    const facing = d > 0.3 ? (dx * fx + dz * fz) / d : 1;
    const score = d * (1 - FACING_BIAS * facing);
    if (score < bestScore && eligible(it)) {
      bestScore = score;
      best = it;
    }
  }
  return best;
}

function markerHeight(it: Interactable): number {
  switch (it.kind) {
    case 'streetlight':
      return 3.6;
    case 'bell':
    case 'portal':
      return 2.8;
    case 'door':
      return 2.6;
    case 'fountain':
      return 2.2;
    case 'pickup':
    case 'hidden':
      return 0.8;
    default:
      return 1.6;
  }
}

/** Call every ~100 ms; cheap (≈100 interactables + ≤50 players, no allocation). */
export function updateTargeting(): void {
  const lp = runtime.localPlayer;
  const ui = useUiStore.getState();
  if (!lp.ready) {
    target.kind = 'none';
    ui.setPrompt(null);
    ui.setPlayerPrompt(null);
    return;
  }
  const game = useGameStore.getState();
  const me = game.sessionId ? game.players[game.sessionId] : undefined;
  const seated = !!me?.seat;
  const it = seated ? null : findTarget(lp.x, lp.z);
  let itScore = Infinity;
  if (it) {
    const dx = it.position.x - lp.x;
    const dz = it.position.z - lp.z;
    const d = Math.hypot(dx, dz);
    const facing = d > 0.3 ? (dx * Math.sin(lp.rot) + dz * Math.cos(lp.rot)) / d : 1;
    itScore = d * (1 - FACING_BIAS * facing);
  }
  // Nearby players (rendered positions).
  let pid = '';
  let pScore = Infinity;
  let px = 0;
  let pz = 0;
  let py = 0;
  const fx = Math.sin(lp.rot);
  const fz = Math.cos(lp.rot);
  for (const [id, r] of runtime.remotes) {
    const p = r.render;
    if (!p || !p.visible || id === game.sessionId) continue;
    const dx = p.x - lp.x;
    const dz = p.z - lp.z;
    const d = Math.hypot(dx, dz);
    if (d > PLAYER_TARGET_RADIUS) continue;
    if (!sameSpace({ x: lp.x, z: lp.z }, { x: p.x, z: p.z })) continue;
    const facing = d > 0.3 ? (dx * fx + dz * fz) / d : 1;
    // Objects get a small priority: standing next to a bench with friends should still offer "Sit".
    const score = targetScore(d, facing, PLAYER_SCORE_BONUS);
    if (score < pScore) {
      pScore = score;
      pid = id;
      px = p.x;
      py = p.y;
      pz = p.z;
    }
  }
  // Brief YT: the yeti (its pose from the server's leg), both outdoors on the ground.
  let yScore = Infinity;
  const y = seated ? null : yetiTargetable();
  if (y && (lp.level ?? 0) === 0) {
    const dx = y.x - lp.x;
    const dz = y.z - lp.z;
    const d = Math.hypot(dx, dz);
    if (d <= YETI_TARGET_RADIUS && snowOutdoors(pieces.index, { x: lp.x, z: lp.z, level: 0 }) && snowOutdoors(pieces.index, { x: y.x, z: y.z, level: 0 })) {
      yScore = targetScore(d, d > 0.3 ? (dx * fx + dz * fz) / d : 1, YETI_SCORE_BONUS);
    }
  }
  const pick = chooseTarget(it ? itScore : Infinity, pid ? pScore : Infinity, yScore);
  if (it && pick === 'interactable') {
    target.kind = 'interactable';
    target.id = it.id;
    target.x = it.position.x;
    target.z = it.position.z;
    target.y = interactableAnchorY(it);
    target.height = markerHeight(it);
    ui.setPrompt({ interactableId: it.id, label: it.prompt, name: it.name });
    ui.setPlayerPrompt(null);
  } else if (pid && pick === 'player') {
    const info = game.players[pid];
    target.kind = 'player';
    target.id = pid;
    target.x = px;
    target.y = py;
    target.z = pz;
    target.height = 2.25;
    ui.setPrompt(null);
    ui.setPlayerPrompt({ sessionId: pid, name: info?.name ?? 'Someone', label: 'Say hi' });
  } else if (y && pick === 'yeti') {
    target.kind = 'interactable';
    target.id = YETI_TARGET_ID;
    target.x = y.x;
    target.z = y.z;
    target.y = groundHeight(y.x, y.z);
    target.height = 2.9;
    // Quiet "Not yet" while a wave would only be refused (its last wave unanswered, the yeti busy, the gaps).
    ui.setPrompt({ interactableId: YETI_TARGET_ID, label: yetiWaveWait() > 0 ? YETI_NOT_YET : 'Wave', name: YETI_LABEL.name });
    ui.setPlayerPrompt(null);
  } else {
    target.kind = 'none';
    ui.setPrompt(null);
    ui.setPlayerPrompt(null);
  }
}

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

let lastInteract = { id: '', at: 0, retried: false };
let lastStandAt = 0;

/** Send an interact for `id` right now (in range). */
export function interactNow(id: string): void {
  if (performance.now() - lastInteract.at < 250 && lastInteract.id === id) return;
  lastInteract = { id, at: performance.now(), retried: lastInteract.id === id ? lastInteract.retried : false };
  if (id === YETI_TARGET_ID) return waveAtYeti();
  actions.interact(id);
}

/** Brief YT: wave at the yeti (the server decides whether it waves back) and wave yourself (the emote). */
export function waveAtYeti(): void {
  if (yetiActions.wave()) actions.emote('wave');
}

/** Walk to (if needed) and interact. Used by clicks/taps on objects. */
export function interactWith(id: string): void {
  const r = walkToInteract(id);
  if (r === 'now') interactNow(id);
  else if (r === 'failed') useUiStore.getState().notify('info', 'Can’t find a way there.', 2500);
}

export function requestStand(): void {
  const now = performance.now();
  if (now - lastStandAt < 500) return;
  lastStandAt = now;
  actions.stand();
}

function isSeated(): boolean {
  const g = useGameStore.getState();
  return !!(g.sessionId && g.players[g.sessionId]?.seat);
}

function onInteract(): void {
  const ui = useUiStore.getState();
  if (ui.prompt) return interactNow(ui.prompt.interactableId);
  if (ui.playerPrompt) return ui.openPlayerMenu(ui.playerPrompt.sessionId, 'keyboard');
  if (isSeated()) requestStand();
}

/**
 * Brief JP: what Space does — stand up when seated (it never jumps out of a seat), else jump (not while
 * building, not with jumping switched off). It no longer interacts (E does) or waves (G does).
 */
export function contextualAction(o: { seated: boolean; building: boolean; jump: boolean }): 'stand' | 'jump' | 'none' {
  if (o.seated) return 'stand';
  if (o.building || !o.jump) return 'none';
  return 'jump';
}

function onContextual(): void {
  const a = contextualAction({ seated: isSeated(), building: useBuildStore.getState().mode !== 'off', jump: jumpEnabled() });
  if (a === 'stand') requestStand();
  else if (a === 'jump') requestJump();
}

function onWave(): void {
  actions.emote('wave');
}

function onEscape(): void {
  const ui = useUiStore.getState();
  if (ui.playerMenu) return ui.closePlayerMenu();
  if (ui.panel) return ui.closePanel();
  if (hasPath()) return cancelPath();
  if (useCameraStore.getState().free) return cameraControls.recenter();
  if (ui.chatOpen) ui.setChatOpen(false);
}

function onChat(): void {
  useUiStore.getState().setChatOpen(true);
}

/** Wire input actions and interact results. Returns cleanup. */
export function installInteraction(): () => void {
  const offs = [
    // Brief LD: ladders (client side: the server resolves them in its own ladder branch).
    addInteractableResolver((id) => ladderTarget(id) ?? undefined),
    addExtraInteractables(laddersNear),
    onAction('interact', onInteract),
    onAction('contextual', onContextual),
    onAction('wave', onWave),
    onAction('escape', onEscape),
    onAction('chat', onChat),
    net.on(S2C.interactResult, (r) => {
      const ui = useUiStore.getState();
      if (!r.ok) {
        const it = getInteractable(r.id);
        if (r.error === 'too_far' && !lastInteract.retried && it) {
          // Prediction said we were in range; walk a little closer and try once more (quietly).
          lastInteract.retried = true;
          const res = walkToInteract(r.id);
          if (res === 'now') setTimeout(() => actions.interact(r.id), 300);
          return;
        }
        const notice = interactErrorNotice(r.error, it?.kind, it?.name);
        if (notice) ui.notify(notice.level, notice.text, notice.ttlMs);
        return;
      }
      if (!r.ui) return;
      switch (r.ui.panel) {
        case 'sign':
        case 'inspect':
          ui.openPanel({ kind: r.ui.panel, title: r.ui.title, text: r.ui.text });
          break;
        case 'gazette':
        case 'memory':
          ui.openPanel({ kind: r.ui.panel });
          break;
        case 'mailbox':
          ui.openPanel({ kind: 'mailbox', mailboxId: r.ui.mailboxId, canSend: r.ui.canSend });
          break;
        case 'discovery':
          ui.openPanel({ kind: 'discovery', discoveryId: r.ui.discoveryId, name: r.ui.name, text: r.ui.text, firstTime: r.ui.firstTime });
          break;
        case 'activity':
          // The store's try-on mirror is the customisation screen.
          if (getStation(r.ui.station)?.kind === 'mirror') ui.openPanel({ kind: 'customize' });
          else ui.openPanel(r.ui.message ? { kind: 'activity', station: r.ui.station, message: r.ui.message } : { kind: 'activity', station: r.ui.station });
          break;
      }
    }),
  ];
  return () => {
    for (const o of offs) o();
  };
}
