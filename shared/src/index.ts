/**
 * @elsewhere/shared — contracts and pure logic shared by client and server.
 * No DOM / Node APIs allowed in this package.
 */
export * from './math.js';
export * from './config.js';
export * from './appearance.js';
export * from './clock.js';
export * from './protocol.js';
export * from './memory.js';
export * from './collision.js';
export * from './building.js';
export * from './world/index.js';
export * from './activities.js';
export * from './buildEnclosure.js';
export * from './homes.js';
export * from './helpers.js';
export * from './levels.js';
export * from './jump.js';
// Brief MN: menu boards (a building submodule that reads buildEnclosure.ts, so exported here, not from ./building.js).
export * from './building/menu.js';
export * from './weather.js';
export * from './modTools.js';
export * from './perfReading.js';
export * from './gatherings.js';
export * from './today.js';
export * from './snowplay.js';
export * from './yeti.js';
