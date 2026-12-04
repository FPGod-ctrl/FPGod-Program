/**
 * Where the file is up to, as a row of the five pipeline stages. Each stage
 * says what moves the client on; the "move on" button takes them to the next
 * stage (after Implementation, to Cover in force). Any step can also be
 * clicked directly, and the outcomes at the end take the file off the board.
 */
export default function StagePath({ stages, current, onChange, busy }) {
  const open = stages.filter((s) => s.open);
  const closed = stages.filter((s) => !s.open);
  const idx = open.findIndex((s) => s.key === current);
  // Every step is behind a file whose cover went in force — not one on hold or dropped.
  const won = closed.find((s) => s.key === current)?.outcome === 'won';
  const here = idx >= 0 ? open[idx] : null;
  const next = here ? (open[idx + 1] || closed.find((s) => s.outcome === 'won')) : null;

  return (
    <div className="stage-path-wrap">
      <ol className="stage-path" aria-label="Pipeline stage">
        {open.map((s, i) => {
          const state = s.key === current ? 'current' : (won || (idx >= 0 && i < idx)) ? 'done' : '';
          return (
            <li key={s.key} className={`path-step ${state}`}>
              <button
                type="button"
                disabled={busy}
                title={s.exit ? `${s.label}: moves on when ${s.exit.toLowerCase()}` : s.label}
                aria-current={s.key === current ? 'step' : undefined}
                onClick={() => s.key !== current && onChange(s.key)}
              >
                {state === 'done' && <span aria-hidden="true">✓ </span>}
                {i + 1}. {s.label}
              </button>
            </li>
          );
        })}
      </ol>
      {here && next && (
        <div className="path-advance">
          <span className="muted small">Moves on when: <strong>{here.exit}</strong></span>
          <button type="button" className="btn sm primary" disabled={busy} onClick={() => onChange(next.key)}>
            ✓ {here.exit} → {next.label}
          </button>
        </div>
      )}
      <div className="path-outcomes" role="group" aria-label="Outcome">
        <span className="path-outcomes-label">Close the file</span>
        {closed.map((s) => (
          <button
            key={s.key}
            type="button"
            disabled={busy}
            className={`path-out o-${s.key} ${current === s.key ? 'on' : ''}`}
            title={s.label}
            onClick={() => onChange(current === s.key ? null : s.key)}
          >
            {s.label}
          </button>
        ))}
      </div>
    </div>
  );
}
