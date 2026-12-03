/**
 * Brief MO: moderating from inside the game. The wire types of C2S.mod and its answers. The server decides
 * every action: the session's own stored profile must be listed in MODERATOR_PROFILES and registered, checked
 * on every action (server/src/moderation/moderators.ts). Nothing here grants anything.
 */
export type ModSanctionKind = 'chat_mute' | 'ban' | 'build_ban';
/** The only durations a moderator may pick (minutes; null = permanent, ban only). */
export const MOD_DURATIONS: Record<ModSanctionKind, readonly (number | null)[]> = {
  chat_mute: [60, 1440],
  build_ban: [1440, 10080],
  ban: [1440, 10080, null],
};
export type ModActionPayload =
  | { action: 'sanction'; profileId: string; kind: ModSanctionKind; minutes: number | null; reason: string }
  | { action: 'lift'; sanctionId: string }
  | { action: 'kick'; profileId: string; reason?: string }
  | { action: 'removePiece'; pieceId: string }
  | { action: 'removePieces'; profileId: string }
  | { action: 'removeNote'; noteId: string }
  | { action: 'listReports' }
  | { action: 'resolveReport'; reportId: string; note?: string };
export type ModRefusal = 'not_moderator' | 'bad_request' | 'rate_limited' | 'not_found' | 'self' | 'other_moderator' | 'reason_required' | 'failed';
export interface ModResultPayload {
  action: ModActionPayload['action'];
  ok: boolean;
  reason?: ModRefusal;
  text: string;
  removed?: number;
}
export interface ModStatusPayload {
  moderator: true;
}
export interface ModReportWire {
  id: string;
  ts: number;
  reason: string;
  targetProfileId: string;
  targetName: string;
  reporterName: string;
  details: string;
  evidence: string[];
}
export interface ModSanctionWire {
  id: string;
  profileId: string;
  name: string;
  kind: ModSanctionKind;
  reason: string;
  createdAt: number;
  expiresAt: number | null;
  createdBy: string;
}
export interface ModReportsPayload {
  reports: ModReportWire[];
  sanctions: ModSanctionWire[];
}
export const MOD_REASON_MAX = 200;
export const MOD_NOTE_MAX = 200;
