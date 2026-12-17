import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { ministryForMonth, visitCountsForMonth } from '../lib/records';
import { currentMonth, formatHM, monthName, recentMonths } from '../lib/time';
import type { Go } from '../nav';

/**
 * Monthly report (hours, Studies). Opens on the current month; past months (the 11 before it)
 * are picked from the dropdown.
 */
export default function MonthSummary({ go }: { go: Go }) {
  const current = currentMonth();
  const pastMonths = recentMonths(current, 12).slice(1);
  const [month, setMonth] = useState(current);
  // If the app stays open across months and the pick drops off the list, show the current month
  const shownMonth = month === current || pastMonths.includes(month) ? month : current;
  const isCurrent = shownMonth === current;

  const data = useLiveQuery(async () => {
    const [{ total }, visits] = await Promise.all([ministryForMonth(shownMonth), visitCountsForMonth(shownMonth)]);
    return { total, study: visits.study };
  }, [shownMonth]);

  if (!data) return null;

  return (
    <section className="card summary">
      <div className="card-head">
        <h2>{monthName(shownMonth)} report</h2>
        <div className="segmented small month-switch">
          <select
            className={isCurrent ? undefined : 'on'}
            aria-label="Past months"
            value={isCurrent ? '' : shownMonth}
            onChange={(e) => setMonth(e.target.value)}
          >
            <option value="" disabled>
              Past
            </option>
            {pastMonths.map((m) => (
              <option key={m} value={m}>
                {monthName(m).slice(0, 3)} {m.slice(0, 4)}
              </option>
            ))}
          </select>
          <button type="button" className={isCurrent ? 'on' : undefined} onClick={() => setMonth(current)}>
            {monthName(current).slice(0, 3)}
          </button>
        </div>
      </div>
      {/* key: replays the fade-in whenever another month is picked */}
      <div className="summary-grid" key={shownMonth}>
        <Stat value={formatHM(data.total)} label="Hours" />
        <Stat value={data.study} label="Studies" />
      </div>
      <button className="link all-reports" onClick={() => go({ name: 'reports' })}>
        View all reports ›
      </button>
    </section>
  );
}

function Stat({ value, label }: { value: string | number; label: string }) {
  return (
    <div>
      <span className="num">{value}</span>
      <span className="lbl">{label}</span>
    </div>
  );
}
