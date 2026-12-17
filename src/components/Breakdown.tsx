import type { ActivityMinutes } from '../lib/records';
import { formatHM } from '../lib/time';

/** Hours per activity (used on the All reports page). */
export default function Breakdown({ rows }: { rows: ActivityMinutes[] }) {
  if (rows.length === 0) return null;
  return (
    <ul className="breakdown">
      {rows.map((r) => (
        <li key={r.activity}>
          <span>{r.activity}</span>
          <span>{formatHM(r.minutes)}</span>
        </li>
      ))}
    </ul>
  );
}
