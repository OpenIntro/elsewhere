/**
 * Brief SD: the Seed House panels — the seed box (take today's packet) and a plot (plant here / water).
 * Opened like every station panel (the server's interact answer → ActivityPanel → here). Everything shown
 * comes from the player's own S2C.garden; the buttons send requests and the server answers each one.
 * Nobody's name, no count of waterers and no watering time is ever shown (the server never sends them).
 */
import { getInteractable } from '@elsewhere/shared';
import { gardenPlant, gardenTake, gardenWater, packetWords, plotHint, plotWords, resultText, useGardenStore } from '../net/garden.js';
import { interactWith } from '../player/index.js';
import { Icon } from '../ui/icons.js';
import { bedMapCells, gardenPlotIds, type BedCell } from './bedMap.js';
import { Sheet } from '../ui/primitives.js';
import './garden.css';

const TAKE = ['take'] as const;
const TEND = ['plant', 'water'] as const;

function subjectOf(id: string): { x: number; z: number } | null {
  const p = getInteractable(id)?.position;
  return p ? { x: p.x, z: p.z } : null;
}

/** The answer to this player's last request of one of these kinds. */
function Result({ actions }: { actions: readonly ('take' | 'plant' | 'water')[] }) {
  const r = useGardenStore((s) => s.result);
  if (!r || !actions.includes(r.action)) return null;
  return (
    <p className={`act-result${r.ok ? '' : ' is-no'}`} role="status" data-testid="garden-result" data-ok={r.ok ? '1' : '0'} data-error={r.error ?? ''}>
      {r.ok ? <Icon name="check" size={15} /> : null}
      {resultText(r)}
    </p>
  );
}

const PLOT_IDS = gardenPlotIds();

/**
 * Cycle 12 (Brief GB): the six beds at a glance, from this player's own S2C.garden only (stage, kind, and the
 * two flags only their copy carries). A tap on a cell does what a tap on that plot in the world does
 * (`interactWith`: walk up if needed, then the interact the server answers by opening that plot's sheet); it
 * sends nothing else. `open` outlines the plot whose sheet this is.
 */
export function BedMap({ open, onPick = interactWith }: { open?: string; onPick?(id: string): void }) {
  const plots = useGardenStore((s) => s.plots);
  const enabled = useGardenStore((s) => s.enabled);
  return <BedMapView cells={bedMapCells(plots, PLOT_IDS)} enabled={enabled} open={open} onPick={onPick} />;
}

/** The map itself (pure on its props; unit tested). */
export function BedMapView({ cells, enabled, open, onPick }: { cells: readonly BedCell[]; enabled: boolean; open?: string; onPick(id: string): void }) {
  return (
    <figure className="bedmap" data-testid="garden-map" data-enabled={enabled ? '1' : '0'}>
      <div className="bedmap__grid" role="group" aria-label="The six garden plots">
        {cells.map((c) => {
          const marks = [c.mine ? 'yours' : null, c.wateredByMe ? 'watered today' : null].filter(Boolean) as string[];
          const isOpen = c.id === open;
          return (
            <button
              key={c.id}
              type="button"
              className={`bedmap__cell is-${c.stage}${c.mine ? ' is-mine' : ''}${isOpen ? ' is-open' : ''}`}
              onClick={() => onPick(c.id)}
              title={c.hint}
              aria-label={`Plot ${c.n}: ${[c.words, ...marks].join(', ')}`}
              aria-current={isOpen ? 'true' : undefined}
              data-testid="garden-map-cell"
              data-plot={c.id}
              data-row={c.row}
              data-stage={c.stage}
              data-kind={c.kind ?? ''}
              data-mine={c.mine ? '1' : '0'}
              data-watered={c.wateredByMe ? '1' : '0'}
            >
              <span className="bedmap__n" aria-hidden="true">{c.n}</span>
              <span className="bedmap__words">{c.words}</span>
              {marks.length ? <span className="bedmap__marks">{marks.join(' · ')}</span> : null}
            </button>
          );
        })}
      </div>
      <figcaption className="bedmap__caption">{enabled ? 'From the path' : 'From the path · the garden is resting'}</figcaption>
    </figure>
  );
}

export function SeedBoxPanel({ station, onClose }: { station: string; onClose(): void }) {
  const enabled = useGardenStore((s) => s.enabled);
  const packet = useGardenStore((s) => s.packet);
  const canTake = useGardenStore((s) => s.canTake);
  const pending = useGardenStore((s) => s.pending);
  return (
    <Sheet title="The Seed House" eyebrow="Take a packet · plant it · water each other’s" icon="sparkle" onClose={onClose} testId="panel-garden-box" peek subject={subjectOf(station)} className="sheet--garden">
      <Result actions={TAKE} />
      <section className="section garden">
        {!enabled ? (
          <>
            <p className="small" data-testid="garden-paused">
              The Seed House garden is resting for now. The plots are still here to look at.
            </p>
            <BedMap />
          </>
        ) : (
          <>
            <p className="small garden__intro">One packet a day for everyone. Plant it in a free plot, and water any plant once a day — a plant only flowers if at least two different people have watered it.</p>
            {packet ? (
              <p className="garden__packet" data-testid="garden-packet" data-kind={packet}>
                You are holding {packetWords(packet)}. Plant it in a free plot.
              </p>
            ) : null}
            <BedMap />
            <div className="garden__actions">
              <button type="button" className="btn btn--primary" disabled={pending > 0} onClick={() => gardenTake()} data-testid="garden-take">
                {canTake ? 'Take a packet' : 'Take a packet (one a day)'}
              </button>
            </div>
          </>
        )}
      </section>
    </Sheet>
  );
}

export function PlotPanel({ station, onClose }: { station: string; onClose(): void }) {
  const enabled = useGardenStore((s) => s.enabled);
  const plot = useGardenStore((s) => s.plots.find((p) => p.id === station));
  const packet = useGardenStore((s) => s.packet);
  const pending = useGardenStore((s) => s.pending);
  const name = getInteractable(station)?.name ?? 'Garden plot';
  if (!plot) {
    return (
      <Sheet title={name} eyebrow="The Seed House garden" icon="sparkle" onClose={onClose} testId="panel-garden-plot" peek subject={subjectOf(station)} className="sheet--garden">
        <section className="section garden">
          <p className="small" data-testid="garden-plot-closed">
            This plot is not in use.
          </p>
          <BedMap open={station} />
        </section>
      </Sheet>
    );
  }
  const empty = !plot.stage;
  return (
    <Sheet title={name} eyebrow="The Seed House garden" icon="sparkle" onClose={onClose} testId="panel-garden-plot" peek subject={subjectOf(station)} className="sheet--garden">
      <Result actions={TEND} />
      <section className="section garden">
        <p className="garden__stage" data-testid="garden-stage" data-stage={plot.stage ?? 'empty'} data-kind={plot.kind ?? ''}>
          {plotWords(plot)}
          {plot.mine ? <span className="garden__mine"> · yours</span> : null}
        </p>
        <p className="small muted">{plotHint(plot)}</p>
        <BedMap open={station} />
        {enabled ? (
          <div className="garden__actions">
            {empty ? (
              <button type="button" className="btn btn--primary" disabled={pending > 0} onClick={() => gardenPlant(station)} data-testid="garden-plant">
                {packet ? `Plant ${packetWords(packet).replace(/^a packet of /, '')} here` : 'Plant here'}
              </button>
            ) : (
              <button type="button" className="btn btn--primary" disabled={pending > 0} onClick={() => gardenWater(station)} data-testid="garden-water">
                {plot.wateredByMe ? 'Water (done today)' : 'Water'}
              </button>
            )}
          </div>
        ) : (
          <p className="small" data-testid="garden-paused">
            The Seed House garden is resting for now.
          </p>
        )}
      </section>
    </Sheet>
  );
}
