import { create } from 'zustand';
export type PromptId = 'gathering' | 'keepPlace' | 'perfReading' | 'snowInvite';
const PRIORITY: Record<PromptId, number> = { gathering: 0, keepPlace: 1, perfReading: 2, snowInvite: 3 }; // Brief SF: the snow invitation last
interface PromptSlotState { wanting: PromptId[]; want(id: PromptId, on: boolean): void }
export const usePromptSlot = create<PromptSlotState>()((set) => ({
  wanting: [],
  want: (id, on) => set((s) => ({ wanting: on ? (s.wanting.includes(id) ? s.wanting : [...s.wanting, id]) : s.wanting.filter((w) => w !== id) })),
}));
/** True when `id` wants the slot and no higher-priority prompt does. */
export function slotTurn(wanting: readonly PromptId[], id: PromptId): boolean {
  return wanting.includes(id) && wanting.every((w) => PRIORITY[w] >= PRIORITY[id]);
}
