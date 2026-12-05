export { net, NetClient, type ConnectOptions, type NetLifecycleEvent } from './connection.js';
export { actions } from './actions.js';
export { rest, RestError, setAuthToken } from './rest.js';
export { sampleRemote, sampleBuffer, pushSnapshot, removeRemote, EXTRAPOLATE_MS, TELEPORT_DISTANCE } from './interpolation.js';
export { installDebugHook, registerDebugSection, registerDebugQuery, type DebugSnapshot } from './debug.js';
export { ClientRateLimiter } from './rateLimit.js';
// Brief WS: the weather store subscribes to S2C.weather when this module loads.
import './weather.js';
// Brief MO: the moderator store (S2C.modStatus / modResult / modReports) — UI only; the server decides.
import './moderation.js';
// Server-time sync: read-only `snapshot().clockSync` (target / applied offset, best round trip, samples, snaps).
import { clockSync } from './clockSync.js';
import { registerDebugSection as registerClockDebug } from './debug.js';
registerClockDebug('clockSync', () => clockSync.state(Date.now()));
import './gatherings.js';
// Brief SF: snow play (roster, throws, the Snow play switch; S2C.snowPlayers / snowball / snowballResult).
import './snowplay.js';
// Brief YT: the snow yeti (S2C.yeti / yetiResult; the pose from the server's leg, C2S.yeti waves).
import './yeti.js';
