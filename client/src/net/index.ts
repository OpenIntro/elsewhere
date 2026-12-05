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
// Brief SD: the Seed House garden store (S2C.garden / gardenResult); snapshot().garden.
import './garden.js';
// Brief VR: the client build check after each fresh join ("Elsewhere was updated"); snapshot().update.
import './update.js';
