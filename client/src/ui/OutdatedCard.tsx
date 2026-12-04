/**
 * Brief VR: the honest stop after a protocol change. The server refused this page's protocol version
 * (`protocol_mismatch`, net/connection.ts): instead of "Reconnecting… (try 37)" for ever, a calm full-screen
 * card with one Reload button. Never reloads by itself. Reuses ErrorScreen's look (errors.css), not its
 * diagnostics.
 */
import { useUpdateStore } from '../net/update.js';
import './errors.css';

export function OutdatedCard() {
  const outdated = useUpdateStore((s) => s.outdated);
  if (!outdated) return null;
  return (
    <div className="error-screen" role="alertdialog" aria-labelledby="outdated-title" data-testid="outdated-card">
      <div className="error-screen__card">
        <h2 id="outdated-title" className="error-screen__title">
          Elsewhere was updated.
        </h2>
        <p className="error-screen__lede">Reload to keep playing.</p>
        <div className="error-screen__actions">
          <button type="button" className="error-screen__btn error-screen__btn--primary" onClick={() => location.reload()} data-testid="outdated-reload">
            Reload
          </button>
        </div>
      </div>
    </div>
  );
}
