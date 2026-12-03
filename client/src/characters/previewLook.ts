/**
 * Brief QL: "Edit character" on phone / safe graphics tiers previews the draft look on your own
 * character in the world instead of opening a second WebGL context. This is that local-only
 * appearance override: CustomizationScreen sets it while the sheet is open, LocalPlayer draws it in
 * place of the saved look, and it is cleared when the sheet closes (Save or Cancel). Nothing here is
 * sent anywhere: the server only hears of a look on Save (C2S.updateProfile), as before.
 */
import { create } from 'zustand';
import type { Appearance } from '@elsewhere/shared';
import { registerDebugSection } from '../net/debug.js';

interface PreviewLookState {
  /** The draft look your own character wears in the world, or null (the saved look). */
  look: Appearance | null;
  /** How many different looks were shown since the last clear (tests). */
  shown: number;
  set(look: Appearance): void;
  clear(): void;
}

export const usePreviewLook = create<PreviewLookState>()((set) => ({
  look: null,
  shown: 0,
  set: (look) => set((s) => (s.look === look ? s : { look, shown: s.shown + 1 })),
  clear: () => set({ look: null, shown: 0 }),
}));

registerDebugSection('previewLook', () => {
  const s = usePreviewLook.getState();
  return { active: s.look !== null, shown: s.shown, look: s.look ? JSON.stringify(s.look) : null };
});
