/**
 * Island map drawn from shared world data (coastline, creek, paths, decks,
 * buildings, trees, named places). Turned to match the camera so "up" is where
 * you are looking. Hidden things are never marked; The Unknown stays in fog.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { ACTIVITY_KEYS, BUILDINGS, CREEK_POINTS, DECKS, FOUNTAIN, INTERIORS, LOCATIONS, PATHS, TREES, landOutline, type Location, type LocationId } from '@elsewhere/shared';
import { useCameraStore, BASE_YAW } from '../../player/index.js';
import { useGameStore } from '../../state/gameStore.js';
import { runtime } from '../../state/runtime.js';
import { useUiPrefs } from '../localState.js';
import { Icon } from '../icons.js';
import { Sheet, Toggle } from '../primitives.js';
import { useHomesStore } from '../../build/homes.js';
import { useBuildStore } from '../../build/store.js';
import { DISTRICT_LABEL_OFFSET, estimateWidth, fitView, fixedMapRects, isPinOnly, pinRect, placeLabels, textRect, toScreen, type Measure, type PlacedLabel, type Placement } from '../lib/mapLabels.js';
import { useLettersStore } from '../../net/letters.js';
import { letterMarkers } from '../letterNotice.js';
import { liveMarkers, useGatheringsStore } from '../../net/gatherings.js';
import { useTicker } from '../hooks.js';

const UNKNOWN = LOCATIONS.find((l) => l.id === 'the_unknown')!;
/** The Post House (Brief ML): always labelled; an envelope sits on it while you have unread letters. */
const POST_HOUSE = BUILDINGS.find((b) => INTERIORS.some((i) => i.purpose === 'post' && i.buildingId === b.id)) ?? null;
const POST_HOUSE_NAME = 'Post House';
const POST_SIZE = 3;
/** A small envelope (screen-aligned, ~3.6 x 2.6 units), drawn above the place it marks. */
const ENVELOPE = 'M-1.8 -1.3 H1.8 V1.3 H-1.8 Z M-1.8 -1.3 L0 0.2 L1.8 -1.3';
/** Brief GA: a gathering happening now (a small star, screen-aligned, ~3.6 units across). */
const STAR = 'M0 -1.9 L0.55 -0.6 L1.9 -0.55 L0.85 0.3 L1.2 1.7 L0 0.9 L-1.2 1.7 L-0.85 0.3 L-1.9 -0.55 L-0.55 -0.6 Z';
const pinLabel = (h: { name: string; ownerName: string }) => (h.name ? `${h.name} · ${h.ownerName}` : `${h.ownerName}’s home`);
const deg = (r: number) => (r * 180) / Math.PI;
const pts = (list: readonly { x: number; z: number }[]) => list.map((p) => `${p.x.toFixed(1)},${p.z.toFixed(1)}`).join(' ');

/** Short label lines so names sit nicely on the map. */
const LABEL_OFFSET: Readonly<Record<string, number>> = DISTRICT_LABEL_OFFSET;

/** Map label type: district labels 600 4.2px (letter-spacing 0.02em), pin labels 500 2.8px. */
const PIN_SIZE = 2.8;
/** The little house drawn at a pinned home (screen-aligned, ~3.2 x 3.4 units). */
const PIN_ICON = 'M0 -2.2 L-1.6 -0.8 V1.2 H1.6 V-0.8 Z';
const LABEL_STROKE = 1.1;

/** Text width in view-box units, measured with the real display face when a canvas is available. */
function makeMeasure(weight: number, letterSpacingEm: number, italic = false): Measure {
  let ctx: CanvasRenderingContext2D | null = null;
  let family = '';
  try {
    ctx = document.createElement('canvas').getContext('2d');
    family = getComputedStyle(document.documentElement).getPropertyValue(italic ? '--font-serif' : '--font-display').trim();
  } catch {
    ctx = null;
  }
  return (text, size) => {
    const spacing = text.length * letterSpacingEm * size + LABEL_STROKE;
    if (!ctx || !family) return estimateWidth(text, size) + spacing;
    // Measure at 100px (canvas rounds tiny sizes), then scale down.
    ctx.font = `${italic ? 'italic ' : ''}${weight} 100px ${family}`;
    return (ctx.measureText(text).width * size) / 100 + spacing;
  };
}

interface Dot {
  id: string;
  x: number;
  z: number;
  rot: number;
}

function useLivePositions(enabled: boolean): { me: Dot | null; others: Dot[] } {
  const [state, setState] = useState<{ me: Dot | null; others: Dot[] }>({ me: null, others: [] });
  useEffect(() => {
    let raf = 0;
    let last = 0;
    const loop = (t: number) => {
      raf = requestAnimationFrame(loop);
      if (t - last < 120) return;
      last = t;
      const lp = runtime.localPlayer;
      const me = lp.ready ? { id: 'me', x: lp.x, z: lp.z, rot: lp.rot } : null;
      const others: Dot[] = [];
      if (enabled) {
        runtime.remotes.forEach((r, id) => {
          const p = r.render?.visible ? r.render : r.buffer[r.buffer.length - 1];
          if (p) others.push({ id, x: p.x, z: p.z, rot: p.rot });
        });
      }
      setState({ me, others });
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [enabled]);
  return state;
}

export function MapPanel({ onClose }: { onClose(): void }) {
  const rotation = useCameraStore((s) => s.rotation);
  const yaw = BASE_YAW + (rotation * Math.PI) / 2;
  const showOthers = useUiPrefs((s) => s.mapShowOthers);
  const setPrefs = useUiPrefs((s) => s.set);
  const players = useGameStore((s) => s.players);
  const activities = useGameStore((s) => s.activities);
  /** Real players inside each place's buildings right now (server presence counts; null = no walk-in building). */
  const insideAt = (id: LocationId): number | null => {
    const its = INTERIORS.filter((i) => i.locationId === id);
    if (!its.length) return null;
    let n = 0;
    let known = false;
    for (const i of its) {
      const a = activities[ACTIVITY_KEYS.building(i.id)];
      if (a) {
        known = true;
        n += Math.max(0, Math.round(a.value));
      }
    }
    return known ? n : null;
  };
  const myLocation = useGameStore((s) => (s.sessionId ? s.players[s.sessionId]?.location : ''));
  // Homes their owners chose to show (the server already left out anyone you are in a block relation with). Never online status.
  const homes = useHomesStore((s) => s.homes);
  const pins = useMemo(() => Object.values(homes).filter((h) => h.pinned).sort((a, b) => (a.profileId < b.profileId ? -1 : 1)), [homes]);
  // Your own home is drawn for you even when it is not pinned (pinning is about others seeing it). Never shown to anyone else.
  const myProfileId = useGameStore((s) => s.profile?.profileId);
  const myHome = myProfileId ? (homes[myProfileId] ?? null) : null;
  const waiting = useLettersStore((s) => s.waiting);
  const markers = useMemo(() => letterMarkers(waiting, POST_HOUSE ? POST_HOUSE.position : null, myHome), [waiting, myHome]);
  const { me, others } = useLivePositions(showOthers);
  // Brief GA: gatherings happening now (the server's list for this player), at most 5, on the place or the home's pin.
  const gatheringList = useGatheringsStore((s) => s.list);
  const minute = useTicker(15_000);
  const live = useMemo(() => {
    void minute;
    return liveMarkers(gatheringList, Date.now(), (ownerId) => {
      const h = homes[ownerId];
      return h && h.pinned ? { x: (h.rect.minX + h.rect.maxX) / 2, z: (h.rect.minZ + h.rect.maxZ) / 2 } : null;
    });
  }, [gatheringList, homes, minute]);
  const [selected, setSelected] = useState<Location | null>(null);
  /** A tapped home pin (its name goes in the caption; useful when the pin is drawn without a label). */
  const [tappedPin, setTappedPin] = useState<string | null>(null);
  // Re-measure once the web fonts are in (canvas falls back to another face before that).
  const [fontsReady, setFontsReady] = useState(0);
  useEffect(() => {
    let live = true;
    document.fonts?.ready.then(() => live && setFontsReady((n) => n + 1)).catch(() => {});
    return () => {
      live = false;
    };
  }, []);
  const svgRef = useRef<SVGSVGElement>(null);

  // The coast as it is now: the old island plus Cove Meadow (cycle 05).
  const outline = useMemo(() => landOutline(180), []);
  // Cleared trees (players may clear trees in open land) are not drawn, as in the world.
  const cleared = useBuildStore((s) => s.cleared);
  const trees = useMemo(() => TREES.filter((t) => !cleared.has(t.id) && Math.hypot(t.position.x - UNKNOWN.center.x, t.position.z - UNKNOWN.center.z) > UNKNOWN.radius + 6), [cleared]);

  // ViewBox that fits the rotated island.
  const view = useMemo(() => fitView(outline, yaw), [outline, yaw]);

  // Home pin labels placed around district labels (which never move) and each other, in screen space.
  const pinLabels = useMemo(() => {
    void fontsReady;
    const measureDistrict = makeMeasure(600, 0.02);
    const measureUnknown = makeMeasure(600, 0.08, true);
    const measurePin = makeMeasure(500, 0.02);
    const fixed = fixedMapRects(LOCATIONS, yaw, view, (id, text, size) => (id === 'the_unknown' ? measureUnknown : measureDistrict)(text, size));
    // The Post House label is placed first, clear of the district labels (below it if nothing fits), then kept clear by the pins.
    let post: { label: PlacedLabel; x: number; y: number } | null = null;
    if (POST_HOUSE) {
      const c = toScreen(POST_HOUSE.position.x, POST_HOUSE.position.z, yaw);
      const r = 3.4;
      const [pl] = placeLabels(fixed, [{ id: 'post_house', x: c.x, y: c.y, full: POST_HOUSE_NAME, short: POST_HOUSE_NAME }], measurePin, { bounds: view, fontSize: POST_SIZE, pinRadius: r });
      const width = measurePin(POST_HOUSE_NAME, POST_SIZE);
      const y = c.y + r + 0.6 + (POST_SIZE * 1.2) / 2;
      const label: PlacedLabel = pl && !isPinOnly(pl) ? pl : { id: 'post_house', text: POST_HOUSE_NAME, x: c.x, y, anchor: 'middle', side: 'below', short: false, nudge: 0, rect: textRect(c.x, y, width, POST_SIZE, 'middle') };
      post = { label, x: c.x, y: c.y };
      fixed.push(label.rect, pinRect(c, r));
    }
    const input = pins.map((h) => {
      const c = toScreen((h.rect.minX + h.rect.maxX) / 2, (h.rect.minZ + h.rect.maxZ) / 2, yaw);
      return { id: h.profileId, x: c.x, y: c.y, full: pinLabel(h), short: h.name || h.ownerName };
    });
    // Brief GA: live gatherings' labels go through the same placement (never over a district label or a pin label).
    // The star sits on the place's centre, where the place's own name is: lift it just above that name.
    const districts = fixed.slice(0, LOCATIONS.length);
    const starDy = new Map<string, number>();
    for (const m of live) {
      const c = toScreen(m.x, m.z, yaw);
      const star = pinRect(c, 2.4);
      const under = districts.find((d) => star.x < d.x + d.w && d.x < star.x + star.w && star.y < d.y + d.h && d.y < star.y + star.h);
      const dy = under ? under.y - 2.4 - 0.4 - c.y : 0;
      starDy.set(m.id, dy);
      input.push({ id: `g:${m.id}`, x: c.x, y: c.y + dy, full: `Now: ${m.title}`, short: 'Now' });
    }
    const placed = placeLabels(fixed, input, measurePin, { bounds: view, fontSize: PIN_SIZE });
    const byId = new Map<string, { placement: Placement; x: number; y: number }>();
    const at = new Map(input.map((q) => [q.id, q]));
    for (const p of placed) {
      const pin = at.get(p.id);
      if (pin) byId.set(p.id, { placement: p, x: pin.x, y: pin.y });
    }
    return { byId, post, starDy };
  }, [pins, live, yaw, view, fontsReady]);

  const rot = deg(yaw);
  const counter = `rotate(${-rot})`;
  const othersCount = Object.values(players).filter((p) => !p.isLocal).length;
  const here = LOCATIONS.find((l) => l.id === myLocation);

  return (
    <Sheet title="The Commons" eyebrow="Map" icon="map" size="wide" onClose={onClose} testId="panel-map" className="sheet--map">
      <div className="map">
        <svg ref={svgRef} className="map__svg" viewBox={`${view.x} ${view.y} ${view.w} ${view.h}`} role="img" aria-label={`Map of the island${here ? `. You are at ${here.name}` : ''}`}>
          <defs>
            <radialGradient id="map-fog">
              <stop offset="0" stopColor="#c9c2d6" stopOpacity="0.55" />
              <stop offset="0.6" stopColor="#a49cb6" stopOpacity="0.35" />
              <stop offset="1" stopColor="#a49cb6" stopOpacity="0" />
            </radialGradient>
            <radialGradient id="map-sea" cx="0.5" cy="0.5" r="0.7">
              <stop offset="0" stopColor="#7fa3a6" stopOpacity="0.35" />
              <stop offset="1" stopColor="#7fa3a6" stopOpacity="0" />
            </radialGradient>
            <filter id="map-soft" x="-20%" y="-20%" width="140%" height="140%">
              <feGaussianBlur stdDeviation="2.2" />
            </filter>
          </defs>
          <g transform={`rotate(${rot})`}>
            <circle cx="0" cy="0" r="95" fill="url(#map-sea)" />
            <polygon points={pts(outline)} className="map__shore" />
            <polygon points={pts(outline)} className="map__land" />
            <polyline points={pts(CREEK_POINTS)} className="map__creek" />
            {trees.map((t) => (
              <circle key={t.id} cx={t.position.x} cy={t.position.z} r={0.9 * (t.scale ?? 1)} className="map__tree" />
            ))}
            {PATHS.map((p) => (
              <polyline key={p.id} points={pts(p.points)} className={`map__path map__path--${p.surface}`} style={{ strokeWidth: Math.max(1.2, p.width * 0.75) }} />
            ))}
            {DECKS.map((d) => (
              <rect key={d.id} x={-d.halfWidth} y={-d.halfLength} width={d.halfWidth * 2} height={d.halfLength * 2} transform={`translate(${d.center.x} ${d.center.z}) rotate(${-deg(d.yaw)})`} className="map__deck" />
            ))}
            {BUILDINGS.map((b) => (
              <rect
                key={b.id}
                x={-b.width / 2}
                y={-b.depth / 2}
                width={b.width}
                height={b.depth}
                rx={0.8}
                transform={`translate(${b.position.x} ${b.position.z}) rotate(${-deg(b.yaw)})`}
                className="map__building"
                style={{ fill: b.roofColor }}
              />
            ))}
            <circle cx={FOUNTAIN.position.x} cy={FOUNTAIN.position.z} r={FOUNTAIN.basinRadius} className="map__fountain" />
            {/* Home footprints (under everything else); their markers are drawn above the district labels. */}
            {pins.map((h) => (
              <rect
                key={h.profileId}
                x={h.rect.minX}
                y={h.rect.minZ}
                width={h.rect.maxX - h.rect.minX}
                height={h.rect.maxZ - h.rect.minZ}
                rx={0.5}
                className="map__home"
              />
            ))}
            {myHome && !myHome.pinned ? <rect x={myHome.rect.minX} y={myHome.rect.minZ} width={myHome.rect.maxX - myHome.rect.minX} height={myHome.rect.maxZ - myHome.rect.minZ} rx={0.5} className="map__home map__home--mine" data-testid="map-own-home" /> : null}
            {/* The Unknown: fog, no detail. */}
            <circle cx={UNKNOWN.center.x} cy={UNKNOWN.center.z} r={UNKNOWN.radius + 9} fill="url(#map-fog)" filter="url(#map-soft)" className="map__fog" />
            <circle cx={UNKNOWN.center.x} cy={UNKNOWN.center.z} r={UNKNOWN.radius - 2} className="map__unknown-ring" />

            {showOthers
              ? others.map((o) => (
                  <circle key={o.id} cx={o.x} cy={o.z} r={1.5} className="map__other">
                    <title>{players[o.id]?.name ?? 'Someone'}</title>
                  </circle>
                ))
              : null}
            {me ? (
              <g transform={`translate(${me.x} ${me.z})`} className="map__me">
                <circle r="5.5" className="map__me-halo" />
                <g transform={`rotate(${-deg(me.rot)})`}>
                  <path d="M0 4.6 L-2.4 -1.6 L0 -0.6 L2.4 -1.6 Z" className="map__me-arrow" />
                </g>
              </g>
            ) : null}

            {LOCATIONS.map((l) => {
              const unknown = l.id === 'the_unknown';
              const dy = LABEL_OFFSET[l.id] ?? 0;
              return (
                <g key={l.id} transform={`translate(${l.center.x} ${l.center.z})`}>
                  <g transform={`${counter} translate(0 ${dy})`}>
                    <text className={`map__label${unknown ? ' map__label--unknown' : ''}${l.id === myLocation ? ' is-here' : ''}`} textAnchor="middle" dominantBaseline="middle">
                      {l.name}
                    </text>
                  </g>
                </g>
              );
            })}
            {/* The Post House label: always (Brief ML). */}
            {POST_HOUSE && pinLabels.post ? (
              <g transform={`translate(${POST_HOUSE.position.x} ${POST_HOUSE.position.z})`} aria-hidden="true">
                <g transform={counter}>
                  <text x={pinLabels.post.label.x - pinLabels.post.x} y={pinLabels.post.label.y - pinLabels.post.y} textAnchor={pinLabels.post.label.anchor} dominantBaseline="central" className="map__label map__label--post" data-testid="map-post-house" data-side={pinLabels.post.label.side}>
                    {POST_HOUSE_NAME}
                  </text>
                </g>
              </g>
            ) : null}
            {/* Home pin markers: above the district labels so a pin is never hidden; a paper-coloured halo keeps the text under it readable. */}
            {pins.map((h) => {
              const cx = (h.rect.minX + h.rect.maxX) / 2;
              const cz = (h.rect.minZ + h.rect.maxZ) / 2;
              const label = pinLabel(h);
              const p = pinLabels.byId.get(h.profileId);
              const placed = p && !isPinOnly(p.placement) ? p.placement : null;
              return (
                <g
                  key={h.profileId}
                  transform={`translate(${cx} ${cz})`}
                  data-testid={`map-home-${h.profileId}`}
                  data-label={label}
                  className={`map__pin${placed ? '' : ' map__pin--bare'}`}
                  onClick={() => {
                    setSelected(null);
                    setTappedPin(tappedPin === label ? null : label);
                  }}
                >
                  <g transform={`${counter} scale(0.8)`}>
                    <path d={PIN_ICON} className="map__pin-halo" />
                    <path d={PIN_ICON} className="map__pin-icon" />
                  </g>
                  <title>{label}</title>
                </g>
              );
            })}
            {/* Home pin labels, placed in screen space so they never cover a district label or each other. */}
            {pins.map((h) => {
              const p = pinLabels.byId.get(h.profileId);
              if (!p || isPinOnly(p.placement)) return null;
              const l = p.placement;
              const cx = (h.rect.minX + h.rect.maxX) / 2;
              const cz = (h.rect.minZ + h.rect.maxZ) / 2;
              return (
                <g key={h.profileId} transform={`translate(${cx} ${cz})`} aria-hidden="true">
                  <g transform={counter}>
                    <text x={l.x - p.x} y={l.y - p.y} textAnchor={l.anchor} dominantBaseline="central" className="map__label map__label--pin" data-side={l.side}>
                      {l.text}
                    </text>
                  </g>
                </g>
              );
            })}
            {/* Brief GA: gatherings happening now — a star on the place (or the home's pin) and its label, placed like the pins'. */}
            {live.map((m) => {
              const p = pinLabels.byId.get(`g:${m.id}`);
              const l = p && !isPinOnly(p.placement) ? p.placement : null;
              return (
                <g key={m.id} transform={`translate(${m.x} ${m.z})`} className="map__gathering" data-testid={`map-gathering-${m.id}`} data-label={`Now: ${m.title}`}>
                  <g transform={`${counter} translate(0 ${pinLabels.starDy.get(m.id) ?? 0})`}>
                    <path d={STAR} className="map__gathering-halo" transform="scale(1.45)" />
                    <path d={STAR} className="map__gathering-icon" />
                    {l && p ? (
                      <text x={l.x - p.x} y={l.y - p.y} textAnchor={l.anchor} dominantBaseline="central" className="map__label map__label--pin map__label--gathering" data-side={l.side}>
                        {l.text}
                      </text>
                    ) : null}
                  </g>
                  <title>{`Happening now: ${m.title}`}</title>
                </g>
              );
            })}
            {/* Envelope markers: only on your own map, only while letters wait; on top of everything. */}
            {markers.map((m) => (
              <g key={m.id} transform={`translate(${m.x} ${m.z})`} className="map__letter" data-testid={`map-letter-${m.id}`}>
                <g transform={`${counter} translate(0 -3.2)`}>
                  <path d={ENVELOPE} className="map__letter-halo" />
                  <path d={ENVELOPE} className="map__letter-icon" />
                </g>
                <title>{m.id === 'post_house' ? 'A letter is waiting for you at the Post House' : 'A letter is waiting for you: read it at your letterbox'}</title>
              </g>
            ))}
          </g>
          {/* Compass (screen space, top-right of the drawing). */}
          <g transform={`translate(${view.x + view.w - 10} ${view.y + 10})`} className="map__compass" aria-hidden="true">
            <circle r="6.5" />
            <g transform={`rotate(${rot})`}>
              <path d="M0 -5.2 L1.7 0 L0 -1 L-1.7 0 Z" className="map__compass-n" />
              <text y="-7.6" textAnchor="middle" transform="">
                N
              </text>
            </g>
          </g>
        </svg>

        <div className="map__places" role="list" aria-label="Places">
          {LOCATIONS.map((l) => (
            <button key={l.id} type="button" role="listitem" className={`place-chip${selected?.id === l.id ? ' is-on' : ''}${l.id === myLocation ? ' is-here' : ''}${l.id === 'the_unknown' ? ' is-unknown' : ''}`} onClick={() => {
                setTappedPin(null);
                setSelected(selected?.id === l.id ? null : l);
              }}>
              {l.id === myLocation ? <Icon name="pin" size={14} /> : null}
              {l.name}
              {insideAt(l.id) !== null ? (
                <span className="map__presence" title="Real players inside right now" data-testid={`presence-${l.id}`}>
                  · {insideAt(l.id)} in
                </span>
              ) : null}
            </button>
          ))}
        </div>
        <p className="map__caption" aria-live="polite">
          {tappedPin && !selected ? (
            <>
              <strong>{tappedPin}</strong>
            </>
          ) : selected ? (
            <>
              <strong>{selected.name}.</strong> {selected.id === 'the_unknown' ? 'Few go there. Fewer say what they found.' : selected.description}
              {insideAt(selected.id) !== null ? ` ${insideAt(selected.id) === 0 ? 'Nobody is inside right now.' : `${insideAt(selected.id)} ${insideAt(selected.id) === 1 ? 'person is' : 'people are'} inside right now.`}` : ''}
            </>
          ) : here ? (
            <>
              You are at <strong>{here.name}</strong>.
            </>
          ) : (
            'You are somewhere in between.'
          )}
        </p>
        <div className="map__foot">
          <Toggle label="Show other people" hint={othersCount ? `${othersCount} in this world now` : 'No one else is here right now'} checked={showOthers} onChange={(v) => setPrefs({ mapShowOthers: v })} />
        </div>
      </div>
    </Sheet>
  );
}
