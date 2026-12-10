/**
 * Which browser suites a change can reach (cycle 11, Brief ST; ruling R4). Read by `scripts/e2e-all.mjs --affected
 * <base>`; there is no vitest for `scripts/`, so e2e-all checks this table against its own SUITES on every run.
 *
 * How a changed path is read, in this order (the gate can only over-run, never under-run):
 *  1. ALWAYS_FULL or MORE_FULL matches → every suite.
 *  2. Each suite whose SUITE_MAP globs match → that suite.
 *  3. SMOKE_ONLY matches (docs, Markdown, unit tests, scripts no suite runs) → nothing beyond the smoke set.
 *  4. No glob at all → every suite (an unknown path: fail closed).
 * The SMOKE set always runs. A missing or unknown base, or any git error, also runs every suite (in e2e-all).
 *
 * Adding a suite: one SUITES line in e2e-all.mjs AND one SUITE_MAP entry here (its own script plus the sources it
 * exercises). e2e-all refuses to start (exit 2) when the two lists differ. When unsure, list more globs, not fewer.
 *
 * Globs: `**` any number of path segments, `*` within one segment, `?` one character, `{a,b}` alternatives.
 */

/** Run on every `--affected` pass, whatever changed. */
export const SMOKE = ['acceptance', 'phone', 'update', 'seats'];

/** Brief ST's always-full list (binding): a change here can reach anything. */
export const ALWAYS_FULL = [
  'shared/src/{index,protocol,config,collision,levels,jump}.ts',
  'shared/src/world/**',
  'shared/src/building/**',
  'client/src/player/**',
  'client/src/net/**',
  'client/src/world/{World,geom,materials}.{ts,tsx}',
  'server/src/rooms/**',
  'server/src/{index,services}.ts',
  'package.json',
  'package-lock.json',
  '**/vite.config.*',
  '**/vitest.config.*',
  '**/tsconfig*.json',
  'scripts/lib/**',
  'scripts/e2e-all.mjs',
  'scripts/lib/suiteMap.mjs',
];

/** Also every suite (this table's own choice, on top of the binding list): code every page or every server feature
 *  runs through, where a narrower list would be a guess. */
export const MORE_FULL = [
  'client/index.html',
  'client/public/**',
  'client/src/{App,main}.tsx',
  'client/src/{styles.css,vite-env.d.ts}',
  'client/src/game/**',
  'client/src/state/**',
  '{client,server,shared}/package.json',
  'shared/src/{clock,math}.ts',
  'server/src/env.ts',
  'server/src/auth/**',
  'server/src/interactions/**',
  'server/src/persistence/**',
  'server/src/moderation/**',
  'server/src/activities/**',
  'server/src/http/{api,admin,errors}.ts',
];

/** Paths no browser suite runs: the smoke set is enough (unit tests run in `npm test` on every merge anyway). */
export const SMOKE_ONLY = [
  'docs/**',
  '**/*.md',
  'client/test/**',
  'server/test/**',
  'shared/test/**',
  'scripts/{qa-,perf-,shots-,memory-profile,load-clients,build-scale,restore-backup,rerecord-movement-fixtures}*',
  'scripts/*-screenshots*.mjs',
  'scripts/{server-integration,smoke-two-clients}.mjs',
  // Opt-in or diagnostic suites e2e-all does not run by default (--with-player / --with-ui / by hand).
  'scripts/e2e-{player,ui,doors}.mjs',
  'client/src/audio/verify/**',
  'client/src/characters/gallery/**',
];

// --- feature groups (sources shared by several suites) ---------------------------------------------------------
const BUILD = [
  'client/src/build/**',
  'shared/src/{building,buildEnclosure}.ts',
  'server/src/building/**',
];
const HOMES = [
  'server/src/homes/**',
  'shared/src/{homes,helpers}.ts',
  'client/src/ui/{keepPlace.ts,KeepPlaceToast.tsx}',
  'client/src/ui/panels/HomeHelpers.tsx',
];
const LETTERS = ['server/src/letters/**', 'client/src/ui/{letterNotice.ts,letters.css}', 'client/src/ui/panels/LettersPanel.tsx'];
const ACTIVITIES = [
  'client/src/activities/{Indoor,Keepers,Outdoor,Panels,index}.tsx',
  'client/src/activities/{model,sound}.ts',
  'client/src/activities/activities.css',
  'shared/src/activities.ts',
  'server/src/collective/**',
];
const GARDEN = ['server/src/garden/**', 'client/src/world/Garden.tsx', 'client/src/activities/{GardenPanel.tsx,garden.css}', 'client/src/activities/bedMap.ts', 'client/src/activities/{BedChip.tsx,homeBeds.ts}'];
const WEATHER = ['server/src/weather/**', 'shared/src/weather.ts'];
const MEMORY = ['server/src/{memory,gazette}/**', 'shared/src/{memory,today}.ts', 'client/src/ui/{TodayCard.tsx,today.css}', 'client/src/ui/panels/GazettePanel.tsx'];
const ALMANAC = ['server/src/weather/almanac.ts', 'client/src/ui/panels/{AlmanacView.tsx,almanac.css}'];
const GATHERINGS = ['server/src/gatherings/**', 'shared/src/gatherings.ts', 'client/src/ui/GatheringToast.tsx', 'client/src/ui/panels/{GatheringsPanel.tsx,gatherings.css}'];
const MENU = ['client/src/ui/panels/{MenuPanel.tsx,menu.css}'];
const MODERATION = ['shared/src/modTools.ts', 'client/src/ui/panels/PlayerCard.tsx', 'server/src/chat/**'];
const READINGS = ['shared/src/perfReading.ts', 'server/src/http/perfReadings.ts', 'client/src/ui/{perfReport.ts,PerfPrompt.tsx}', 'client/src/ui/panels/ReadingPanels.tsx'];
const ADDRESS = ['server/src/http/{addressLimits,clientIp}.ts'];
const HOUSEKEEPING = ['server/src/housekeeping/**'];
const UPDATE = ['client/src/ui/{UpdatePill,OutdatedCard}.tsx'];
const TAKEDOWN = ['client/src/ui/TakeDownToast.tsx'];
/** The HUD, the panels' frame, onboarding and the phone controls' surroundings: every page shows them. */
const UI = [
  'client/src/ui/{Chat,CustomizationScreen,ErrorScreen,Hud,Onboarding,Wordmark}.tsx',
  'client/src/ui/{bridge,globals,hooks,index,localState,promptSlot,session,toasts}.ts',
  'client/src/ui/{icons,primitives}.tsx',
  'client/src/ui/{ui,errors}.css',
  'client/src/ui/lib/**',
  'client/src/ui/fonts/**',
  'client/src/ui/panels/{CustomizePanel,MapPanel,SettingsPanel,SimplePanels}.tsx',
];
const CHARACTERS = ['client/src/characters/**', 'shared/src/appearance.ts', 'client/src/audio/**'];
/** The drawn town (World, geom and materials are always-full; the garden has its own group). */
const WORLD = [
  'client/src/world/{Architecture,Cutaway,Fountain,Lamps,Life,Lighting,MeadowDecor,Mechanisms,Nature,Pickups,Sky,Snowfall,Terrain,Unknown,Water,WinterLights}.tsx',
  'client/src/world/{billboard,coverage,cutawayRuntime,env,festiveTree,index,natureMask,objectState,seasonLook,signs,snowCover,winterLightsLayout}.ts',
  // Cycle 11 QA: the town's seasonal palette (TQ); seasonLook.ts, arch/kit.ts and Architecture.tsx import it, so a
  // change here must reach the town suites too, not only springgarden.
  'client/src/world/bloomLook.ts',
  'client/src/world/arch/**',
];

const own = (name) => `scripts/e2e-${name}.mjs`;

/** suite → globs. Every SUITES name in e2e-all.mjs needs an entry (exit 2 otherwise). */
export const SUITE_MAP = {
  acceptance: [own('acceptance'), ...UI, ...WORLD, ...CHARACTERS, ...MEMORY, ...ADDRESS, ...MODERATION],
  interiors: [own('interiors'), ...WORLD, ...ACTIVITIES],
  activities: [own('activities'), ...ACTIVITIES, ...UI],
  build: [own('build'), ...BUILD],
  build2: [own('build2'), ...BUILD],
  roofs: [own('roofs'), ...BUILD, ...WORLD],
  combined: [own('combined'), ...BUILD, ...WORLD, ...ACTIVITIES, ...CHARACTERS],
  'built-interiors': [own('built-interiors'), ...BUILD, ...WORLD],
  phone: [own('phone'), ...UI, ...WORLD, ...CHARACTERS, ...READINGS],
  camera: [own('camera'), ...WORLD, ...UI, ...CHARACTERS],
  homes: [own('homes'), ...BUILD, ...HOMES, ...MODERATION],
  posthouse: [own('posthouse'), ...LETTERS, ...WORLD],
  terrain: [own('terrain'), ...BUILD, ...WORLD],
  drag: [own('drag'), ...BUILD],
  homedoor: [own('homedoor'), ...BUILD, ...HOMES, ...LETTERS, ...MODERATION, ...MEMORY],
  meadow: [own('meadow'), ...BUILD, ...WORLD],
  roomdrag: [own('roomdrag'), ...BUILD],
  helpers: [own('helpers'), ...BUILD, ...HOMES],
  meadow2: [own('meadow2'), ...WORLD],
  helpers2: [own('helpers2'), ...BUILD, ...HOMES],
  glaze: [own('glaze'), ...ACTIVITIES],
  stairs: [own('stairs'), ...BUILD, ...WORLD],
  ladder: [own('ladder'), ...BUILD, ...WORLD],
  upstairs: [own('upstairs'), ...BUILD, ...HOMES, ...WORLD],
  jump: [own('jump'), ...CHARACTERS, ...MENU],
  blank: [own('blank'), ...UI, ...CHARACTERS, ...ADDRESS],
  menu: [own('menu'), ...BUILD, ...MENU, ...ACTIVITIES, ...MEMORY],
  weather: [own('weather'), ...WEATHER],
  snow: [own('snow'), ...WEATHER, ...WORLD],
  winterlights: [own('winterlights'), ...WEATHER, ...WORLD],
  'festive-build': [own('festive-build'), ...BUILD, ...WEATHER],
  resync: [own('resync'), ...LETTERS, ...HOMES, ...MENU, ...WEATHER, ...MEMORY],
  moderate: [own('moderate'), ...MODERATION, ...UI, ...BUILD],
  jumpbutton: [own('jumpbutton'), ...UI, ...CHARACTERS, ...READINGS],
  readings: [own('readings'), ...READINGS, ...UI],
  gatherings: [own('gatherings'), ...GATHERINGS, ...MEMORY, ...READINGS, ...UI],
  arrival: [own('arrival'), ...UI, ...GATHERINGS, ...MEMORY, ...HOMES, ...CHARACTERS, ...ADDRESS],
  leftovers: [own('leftovers'), ...WORLD, ...UI, ...CHARACTERS, ...BUILD],
  seasons: [own('seasons'), ...WEATHER, ...WORLD],
  rain: [own('rain'), ...WEATHER, ...WORLD, ...READINGS],
  update: [own('update'), ...UPDATE, ...UI],
  takedown: [own('takedown'), ...BUILD, ...WEATHER, ...TAKEDOWN],
  disk: [own('disk'), ...HOUSEKEEPING, ...MEMORY],
  seasonlook: [own('seasonlook'), ...WEATHER, ...WORLD],
  seedhouse: [own('seedhouse'), ...GARDEN, ...WEATHER, ...MEMORY, ...MODERATION],
  seats: [own('seats'), ...ADDRESS, ...MODERATION, ...WEATHER],
  memory: [own('memory'), ...MEMORY, ...HOUSEKEEPING, ...ALMANAC],
  gardenlook: [own('gardenlook'), ...GARDEN, ...WEATHER],
  springgarden: [own('springgarden'), ...BUILD, ...WEATHER, 'client/src/world/{bloomLook,geom}.ts', 'client/src/net/weather.ts'],
  overlays: [own('overlays'), ...UI, ...GATHERINGS, ...TAKEDOWN, ...CHARACTERS, ...READINGS],
  townseasons: [own('townseasons'), ...WEATHER, ...WORLD],
  almanac: [own('almanac'), ...WEATHER, ...MEMORY, ...ALMANAC, 'server/src/http/admin.ts'],
  gardenmap: [own('gardenmap'), ...GARDEN, ...WEATHER],
  homebeds: [own('homebeds'), ...GARDEN, ...WEATHER, ...BUILD, ...UI],
};

// --- matching ------------------------------------------------------------------------------------------------
const cache = new Map();
/** A glob as a whole-path regular expression (see the header for the syntax). */
export function globToRegExp(glob) {
  if (cache.has(glob)) return cache.get(glob);
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*' && glob[i + 1] === '*') {
      // `**/` = zero or more whole segments; a trailing `**` = anything below.
      if (glob[i + 2] === '/') {
        re += '(?:[^/]+/)*';
        i += 2;
      } else {
        re += '.*';
        i += 1;
      }
    } else if (c === '*') re += '[^/]*';
    else if (c === '?') re += '[^/]';
    else if (c === '{') {
      const end = glob.indexOf('}', i);
      if (end < 0) throw new Error(`unclosed { in glob ${glob}`);
      re += `(?:${glob
        .slice(i + 1, end)
        .split(',')
        .map((alt) => alt.replace(/[.+^$()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*').replace(/\?/g, '[^/]'))
        .join('|')})`;
      i = end;
    } else re += c.replace(/[.+^$()|[\]\\]/g, '\\$&');
  }
  const out = new RegExp(`^${re}$`);
  cache.set(glob, out);
  return out;
}
export const matchesAny = (file, globs) => globs.find((g) => globToRegExp(g).test(file)) ?? null;

/**
 * The suites a set of changed paths reaches. `suiteNames`: the runnable suites, in run order.
 * Returns { full, reasons[], run[] (in suiteNames order), skipped[] ({ name, why }), paths[] ({ file, suites, how }) }.
 */
export function affectedSuites(changed, suiteNames) {
  const reasons = [];
  const reach = new Set(SMOKE);
  const paths = [];
  for (const file of changed) {
    const full = matchesAny(file, ALWAYS_FULL) ?? matchesAny(file, MORE_FULL);
    if (full) {
      reasons.push(`${file} is on the always-full list (${full})`);
      paths.push({ file, suites: ['(every suite)'], how: full });
      continue;
    }
    const hit = Object.entries(SUITE_MAP)
      .filter(([, globs]) => matchesAny(file, globs))
      .map(([name]) => name);
    for (const n of hit) reach.add(n);
    if (hit.length) {
      paths.push({ file, suites: hit, how: 'map' });
      continue;
    }
    const smoke = matchesAny(file, SMOKE_ONLY);
    if (smoke) {
      paths.push({ file, suites: [], how: `smoke set only (${smoke})` });
      continue;
    }
    reasons.push(`${file} matches no glob in scripts/lib/suiteMap.mjs`);
    paths.push({ file, suites: ['(every suite)'], how: 'unknown path' });
  }
  const full = reasons.length > 0;
  const run = suiteNames.filter((n) => full || reach.has(n));
  const skipped = full
    ? []
    : suiteNames
        .filter((n) => !reach.has(n))
        .map((name) => ({ name, why: "no changed path matches the suite's globs in scripts/lib/suiteMap.mjs" }));
  return { full, reasons, run, skipped, paths };
}

/** Self-check against e2e-all's SUITES: every name mapped, nothing mapped that is not a suite, every glob parses. */
export function mapProblems(suiteNames) {
  const out = [];
  for (const n of suiteNames) if (!Object.hasOwn(SUITE_MAP, n)) out.push(`suite "${n}" has no entry in SUITE_MAP`);
  for (const n of Object.keys(SUITE_MAP)) if (!suiteNames.includes(n)) out.push(`SUITE_MAP entry "${n}" is not in SUITES`);
  for (const n of SMOKE) if (!suiteNames.includes(n)) out.push(`smoke suite "${n}" is not in SUITES`);
  for (const g of [...ALWAYS_FULL, ...MORE_FULL, ...SMOKE_ONLY, ...Object.values(SUITE_MAP).flat()]) {
    try {
      globToRegExp(g);
    } catch (err) {
      out.push(err.message);
    }
  }
  return out;
}
