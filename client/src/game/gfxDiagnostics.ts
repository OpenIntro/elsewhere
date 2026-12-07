/**
 * Graphics diagnostics for the error screen (and the local client error report): what the world
 * canvas ran with and what the GPU said, so a player can screenshot it. Device facts only (tier,
 * pixel ratios, canvas size, GPU renderer string, limits, context-loss details); no personal data.
 * Nothing is sent anywhere.
 */
import { create } from 'zustand';
import type { GfxTier } from './gfxTier.js';

export interface GfxDiagnostics {
  tier: GfxTier | null;
  /** auto / chosen / stepped-down */
  tierReason: string | null;
  deviceDpr: number | null;
  dpr: number | null;
  /** Canvas drawing buffer in device pixels (planned before creation, actual after). */
  canvas: { width: number; height: number } | null;
  shadowMap: number | null;
  antialias: boolean | null;
  /** 1 or 2 (null: no context). */
  webgl: 1 | 2 | null;
  /** UNMASKED_RENDERER_WEBGL (or RENDERER when the debug extension is unavailable). */
  renderer: string | null;
  maxTexture: number | null;
  /** Shader compile / link failures on this context. */
  shaderErrors: number;
  /** For the first shader error: had a webglcontextlost event fired before it; was the context lost when checked. */
  lostBeforeShader: { event: boolean; lostNow: boolean } | null;
  /** statusMessage of the last webglcontextlost event ('' when the browser gave none). */
  lostStatus: string | null;
  /** statusMessage of a webglcontextcreationerror event, when creation failed. */
  creationStatus: string | null;
}

export const EMPTY_DIAGNOSTICS: GfxDiagnostics = {
  tier: null,
  tierReason: null,
  deviceDpr: null,
  dpr: null,
  canvas: null,
  shadowMap: null,
  antialias: null,
  webgl: null,
  renderer: null,
  maxTexture: null,
  shaderErrors: 0,
  lostBeforeShader: null,
  lostStatus: null,
  creationStatus: null,
};

const num = (n: number | null, digits = 2) => (n === null ? '?' : String(Math.round(n * 10 ** digits) / 10 ** digits));
const clip = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1)}…` : s);

/** A few short lines for the error screen (empty when nothing is known). */
export function diagnosticLines(d: GfxDiagnostics): string[] {
  const lines: string[] = [];
  if (d.tier || d.dpr !== null || d.canvas) {
    const parts = [`tier ${d.tier ?? '?'}${d.tierReason ? ` (${d.tierReason})` : ''}`, `dpr ${num(d.deviceDpr)} → ${num(d.dpr)}`];
    if (d.canvas) parts.push(`canvas ${d.canvas.width}×${d.canvas.height} (${((d.canvas.width * d.canvas.height) / 1e6).toFixed(2)} MP)`);
    lines.push(parts.join(' · '));
  }
  {
    const parts = [d.webgl ? `WebGL${d.webgl}` : 'no WebGL context'];
    if (d.renderer) parts.push(clip(d.renderer, 120));
    if (d.maxTexture) parts.push(`max texture ${d.maxTexture}`);
    if (d.shadowMap !== null || d.antialias !== null) parts.push(`shadows ${d.shadowMap ? d.shadowMap : 'off'} · MSAA ${d.antialias ? 'on' : 'off'}`);
    lines.push(parts.join(' · '));
  }
  {
    const parts: string[] = [];
    if (d.shaderErrors) {
      const lb = d.lostBeforeShader;
      parts.push(`shader errors ${d.shaderErrors}${lb ? ` (context-lost event before: ${lb.event ? 'yes' : 'no'}; context lost then: ${lb.lostNow ? 'yes' : 'no'})` : ''}`);
    }
    if (d.lostStatus !== null) parts.push(`lost status: ${d.lostStatus ? clip(d.lostStatus, 80) : '(none given)'}`);
    if (d.creationStatus !== null) parts.push(`creation status: ${d.creationStatus ? clip(d.creationStatus, 80) : '(none given)'}`);
    if (parts.length) lines.push(parts.join(' · '));
  }
  return lines;
}

/** Read WebGL facts from a live context (anything unavailable stays null). */
export function readContextFacts(ctx: WebGLRenderingContext | WebGL2RenderingContext): Pick<GfxDiagnostics, 'webgl' | 'renderer' | 'maxTexture'> {
  const out: Pick<GfxDiagnostics, 'webgl' | 'renderer' | 'maxTexture'> = { webgl: null, renderer: null, maxTexture: null };
  try {
    out.webgl = typeof WebGL2RenderingContext !== 'undefined' && ctx instanceof WebGL2RenderingContext ? 2 : 1;
    const ext = ctx.getExtension('WEBGL_debug_renderer_info');
    const r = ext ? ctx.getParameter(ext.UNMASKED_RENDERER_WEBGL) : ctx.getParameter(ctx.RENDERER);
    out.renderer = typeof r === 'string' && r ? r.replace(/\s+/g, ' ').trim() : null;
    const m = ctx.getParameter(ctx.MAX_TEXTURE_SIZE);
    out.maxTexture = typeof m === 'number' && m > 0 ? m : null;
  } catch {
    /* context lost / unavailable */
  }
  return out;
}

interface DiagState {
  /** Per canvas (`where`: 'world', 'preview'). */
  byWhere: Record<string, GfxDiagnostics>;
  patch(where: string, p: Partial<GfxDiagnostics>): void;
  reset(where: string, p?: Partial<GfxDiagnostics>): void;
}

export const useGfxDiagnostics = create<DiagState>()((set) => ({
  byWhere: {},
  patch: (where, p) => set((s) => ({ byWhere: { ...s.byWhere, [where]: { ...(s.byWhere[where] ?? EMPTY_DIAGNOSTICS), ...p } } })),
  reset: (where, p = {}) => set((s) => ({ byWhere: { ...s.byWhere, [where]: { ...EMPTY_DIAGNOSTICS, ...p } } })),
}));

export function diagnosticsOf(where: string): GfxDiagnostics {
  return useGfxDiagnostics.getState().byWhere[where] ?? EMPTY_DIAGNOSTICS;
}

// webglcontextcreationerror does not bubble, but a capturing listener on window sees it (the canvas is in
// the document when three asks for its context). The latest status message, for the next creation failure.
let lastCreation: { at: number; status: string } | null = null;
let creationHooked = false;
export function hookCreationErrors(): void {
  if (creationHooked || typeof window === 'undefined') return;
  creationHooked = true;
  window.addEventListener(
    'webglcontextcreationerror',
    (ev) => {
      lastCreation = { at: performance.now(), status: String((ev as WebGLContextEvent).statusMessage ?? '') };
    },
    true,
  );
}
/** The creation error status seen in the last `withinMs` (null if none). */
export function recentCreationStatus(withinMs = 5000): string | null {
  if (!lastCreation || typeof performance === 'undefined') return null;
  return performance.now() - lastCreation.at <= withinMs ? lastCreation.status : null;
}
