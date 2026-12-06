import { create } from 'zustand';
export type PromptId = 'gathering' | 'keepPlace' | 'perfReading' | 'takeDown';
const PRIORITY: Record<PromptId, number> = { gathering: 0, keepPlace: 1, perfReading: 2, takeDown: 3 };
interface PromptSlotState { wanting: PromptId[]; want(id: PromptId, on: boolean): void }
export const usePromptSlot = create<PromptSlotState>()((set) => ({
  wanting: [],
  want: (id, on) => set((s) => ({ wanting: on ? (s.wanting.includes(id) ? s.wanting : [...s.wanting, id]) : s.wanting.filter((w) => w !== id) })),
}));
/** True when `id` wants the slot and no higher-priority prompt does. */
export function slotTurn(wanting: readonly PromptId[], id: PromptId): boolean {
  return wanting.includes(id) && wanting.every((w) => PRIORITY[w] >= PRIORITY[id]);
}
/** Brief PO (cycle 11): true while any prompt wants the slot (the place-name banner waits until it is free). */
export function slotWanted(wanting: readonly PromptId[]): boolean {
  return wanting.length > 0;
}
