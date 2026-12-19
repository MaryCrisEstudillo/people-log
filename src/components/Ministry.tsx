import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  DEFAULT_ACTIVITIES,
  DEFAULT_ACTIVITY,
  DEFAULT_GOAL_MIN,
  activityOf,
  db,
  settingKeys,
  type MinistryLog,
} from '../db';
import {
  activityNames,
  deleteActivityName,
  ministryForMonth,
  normalizeActivity,
  saveActivityName,
} from '../lib/records';
import { currentMonth, formatHM, monthName, parseHM, toHM, todayISO } from '../lib/time';

type Editing = null | 'total' | 'goal';

const NEW_ACTIVITY = '__new__';
const MANAGE_ACTIVITIES = '__manage__';

/** Ministry time card: add today's time, see today/total/goal/remaining. Total resets monthly. */
export default function Ministry() {
  const today = todayISO();
  const month = currentMonth();

  const data = useLiveQuery(async () => {
    const [{ logs, logged, total }, goal, activities] = await Promise.all([
      ministryForMonth(month),
      db.settings.get(settingKeys.goal),
      activityNames(),
    ]);
    const todayLogs = logs.filter((l) => l.date === today);
    return {
      logged,
      total,
      goal: goal?.value ?? DEFAULT_GOAL_MIN,
      todayMin: todayLogs.reduce((sum, l) => sum + l.minutes, 0),
      todayLogs,
      activities,
    };
  }, [today, month]);

  const [input, setInput] = useState('');
  const [activity, setActivity] = useState(DEFAULT_ACTIVITY);
  const [newName, setNewName] = useState('');
  const [editing, setEditing] = useState<Editing>(null);
  const [editVal, setEditVal] = useState('');

  if (!data) return null;

  const { todayMin, total, goal, logged, todayLogs, activities } = data;
  const addingNew = activity === NEW_ACTIVITY;
  const managing = activity === MANAGE_ACTIVITIES;
  const ownActivities = activities.filter((a) => !DEFAULT_ACTIVITIES.includes(a));
  const remaining = Math.max(goal - total, 0);
  const pct = goal > 0 ? Math.min(100, (total / goal) * 100) : 0;

  const parsed = parseHM(input);
  const inputInvalid = input.trim() !== '' && parsed === null;
  const editParsed = parseHM(editVal);

  const chosenActivity = addingNew ? normalizeActivity(newName, activities) : activity;
  const canAdd = !!parsed && chosenActivity !== '' && !managing;

  async function add() {
    if (!parsed || !canAdd) return;
    setInput(''); // clear first so a double tap can't add twice
    setActivity(DEFAULT_ACTIVITY); // next entry starts as Ministry again
    setNewName('');
    if (addingNew) await saveActivityName(chosenActivity);
    await db.ministryLogs.add({ date: today, minutes: parsed, activity: chosenActivity, createdAt: Date.now() });
  }

  async function removeName(name: string) {
    const ok = confirm(
      `Delete "${name}" from your activity list?\n\n` +
        'This only removes the name from the Activity list. ' +
        'Time you already recorded under this name stays, and your hours don’t change.',
    );
    if (ok) await deleteActivityName(name);
  }

  /** Save the typed name to the list (no time needed) and pick it. */
  async function saveNewName() {
    const name = await saveActivityName(newName);
    if (!name) return;
    setNewName('');
    setActivity(name);
  }

  async function remove(log: MinistryLog) {
    if (!log.id) return;
    if (!confirm(`Remove ${formatHM(log.minutes)} ${activityOf(log)} from today?`)) return;
    await db.ministryLogs.delete(log.id);
  }

  function startEdit(which: Exclude<Editing, null>) {
    setEditing(which);
    setEditVal(toHM(which === 'total' ? total : goal));
  }

  async function saveEdit() {
    if (editParsed === null) return;
    if (editing === 'total') {
      // Keep the log history; store the difference as this month's correction
      await db.settings.put({ key: settingKeys.totalAdjust(month), value: editParsed - logged });
    } else if (editing === 'goal') {
      await db.settings.put({ key: settingKeys.goal, value: editParsed });
    }
    setEditing(null);
  }

  const editProps = {
    editVal,
    setEditVal,
    valid: editParsed !== null,
    onSave: saveEdit,
    onCancel: () => setEditing(null),
  };

  return (
    <section className="card ministry">
      <div className="card-head">
        <h2>Ministry total</h2>
        <span className="card-sub">{monthName(month, true)}</span>
      </div>

      <div className="m-add">
        <div className="m-input">
          <input
            type="text"
            inputMode="decimal"
            placeholder="Add time today (e.g. 1.15)"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && add()}
            aria-invalid={inputInvalid}
          />
          <small className={inputInvalid ? 'err' : undefined}>
            {inputInvalid
              ? 'Use hours.minutes — minutes must be 00–59'
              : parsed
                ? `= ${formatHM(parsed)}`
                : 'hours.minutes — 1.15 = 1h 15m, .45 = 45m'}
          </small>
        </div>
        <button className="primary" onClick={add} disabled={!canAdd}>
          Add
        </button>
      </div>

      <div className="m-activity">
        {managing ? (
          <>
            <div className="manage-head">
              <span>Your activities</span>
              <button className="link small" onClick={() => setActivity(DEFAULT_ACTIVITY)}>
                Done
              </button>
            </div>
            <ul className="manage">
              {ownActivities.length === 0 && (
                <li className="builtin">You haven't added any yet. Use + New activity… to add one.</li>
              )}
              {ownActivities.map((a) => (
                <li key={a}>
                  <span className="nm">{a}</span>
                  <button className="x" onClick={() => removeName(a)}>
                    Delete
                  </button>
                </li>
              ))}
              <li className="builtin">
                <span className="nm">
                  {DEFAULT_ACTIVITIES.join(', ')} <small>· built in</small>
                </span>
              </li>
            </ul>
            <small>Deleting only removes the name from the list. Past time entries keep it.</small>
          </>
        ) : addingNew ? (
          <>
            <label htmlFor="new-activity">New activity name</label>
            <div className="new-row">
              <input
                id="new-activity"
                type="text"
                autoFocus
                placeholder="e.g. Kingdom Hall cleaning"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && saveNewName()}
              />
              <button className="primary small" onClick={saveNewName} disabled={chosenActivity === ''}>
                Save
              </button>
              <button className="link small" onClick={() => setActivity(DEFAULT_ACTIVITY)}>
                Cancel
              </button>
            </div>
            <small>Save adds it to the list. Or enter a time and tap Add to use it right away.</small>
          </>
        ) : (
          <>
            <label htmlFor="activity">Activity</label>
            <select id="activity" value={activity} onChange={(e) => setActivity(e.target.value)}>
              {activities.map((a) => (
                <option key={a} value={a}>
                  {a}
                </option>
              ))}
              <option value={NEW_ACTIVITY}>+ New activity…</option>
              <option value={MANAGE_ACTIVITIES}>Manage activities…</option>
            </select>
          </>
        )}
      </div>

      {todayLogs.length > 0 && (
        <>
          <div className="entries-cap">Today's entries</div>
          <ul className="entries">
            {todayLogs.map((l) => (
              <li key={l.id}>
                <span className="dur">{formatHM(l.minutes)}</span>
                <span className="act">{activityOf(l)}</span>
                <button className="x" onClick={() => remove(l)}>
                  Remove
                </button>
              </li>
            ))}
          </ul>
        </>
      )}

      <dl className="m-stats">
        <div>
          <dt>Ministry today</dt>
          <dd>{formatHM(todayMin)}</dd>
        </div>
        <EditableRow
          label="Ministry total"
          value={formatHM(total)}
          isEditing={editing === 'total'}
          onEdit={() => startEdit('total')}
          {...editProps}
        />
        <EditableRow
          label="Ministry goal"
          value={formatHM(goal)}
          isEditing={editing === 'goal'}
          onEdit={() => startEdit('goal')}
          {...editProps}
        />
        <div>
          <dt>Remaining</dt>
          <dd className={remaining === 0 ? 'done' : undefined}>
            {remaining === 0 ? 'Goal reached 🎉' : formatHM(remaining)}
          </dd>
        </div>
      </dl>

      <div className="m-bar" role="progressbar" aria-valuenow={Math.round(pct)}>
        <span style={{ width: `${pct}%` }} />
      </div>
    </section>
  );
}

function EditableRow({
  label,
  value,
  isEditing,
  editVal,
  setEditVal,
  valid,
  onEdit,
  onSave,
  onCancel,
}: {
  label: string;
  value: string;
  isEditing: boolean;
  editVal: string;
  setEditVal: (v: string) => void;
  valid: boolean;
  onEdit: () => void;
  onSave: () => void;
  onCancel: () => void;
}) {
  return (
    <div>
      <dt>{label}</dt>
      {isEditing ? (
        <dd className="m-edit">
          <input
            type="text"
            inputMode="decimal"
            value={editVal}
            autoFocus
            onChange={(e) => setEditVal(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && onSave()}
            aria-invalid={!valid}
          />
          <button className="primary small" onClick={onSave} disabled={!valid}>
            Save
          </button>
          <button className="link small" onClick={onCancel}>
            Cancel
          </button>
        </dd>
      ) : (
        <dd>
          {value}
          <button className="link small" onClick={onEdit}>
            Edit
          </button>
        </dd>
      )}
    </div>
  );
}
