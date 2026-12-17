import { useLiveQuery } from 'dexie-react-hooks';
import Breakdown from '../components/Breakdown';
import { allMonthlyReports } from '../lib/records';
import { currentMonth, formatHM, monthName } from '../lib/time';
import type { Go } from '../nav';

/** Every month's hours and Studies, newest first, with the overall total on top. */
export default function ReportsPage({ go }: { go: Go }) {
  const current = currentMonth();
  const data = useLiveQuery(() => allMonthlyReports(current), [current]);

  return (
    <>
      <header className="bar">
        <button className="link" onClick={() => go({ name: 'home' })}>
          ‹ Home
        </button>
        <h1>All reports</h1>
        <span />
      </header>

      {data && (
        <>
          <section className="card summary">
            <div className="card-head">
              <h2>Overall total</h2>
              <span className="card-sub">
                {data.months.length === 1
                  ? monthName(current, true)
                  : `${monthName(data.months.at(-1)!.month, true)} – ${monthName(current, true)}`}
              </span>
            </div>
            <div className="summary-grid">
              <div>
                <span className="num">{formatHM(data.total.minutes)}</span>
                <span className="lbl">Hours</span>
              </div>
              <div>
                <span className="num">{data.total.studies}</span>
                <span className="lbl">Studies</span>
              </div>
            </div>
            <Breakdown rows={data.total.activities} />
          </section>

          <div className="report-head">
            <span>Month</span>
            <span>Hours</span>
            <span>Studies</span>
          </div>
          <ul className="list report-list">
            {data.months.map((r) => (
              <li key={r.month}>
                <span className="month">
                  {monthName(r.month, true)}
                  {r.month === current && <small>This month</small>}
                </span>
                <span>{formatHM(r.minutes)}</span>
                <span>{r.studies}</span>
                {r.activities.length > 0 && (
                  <span className="acts">
                    {r.activities.map((a, i) => (
                      <span key={a.activity}>
                        {i > 0 && ' · '}
                        <span className="act">
                          {a.activity} {formatHM(a.minutes)}
                        </span>
                      </span>
                    ))}
                  </span>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}
