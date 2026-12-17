/* All writes to people, their photos and status history live here, each in one transaction. */
import {
  DEFAULT_ACTIVITIES,
  DEFAULT_ACTIVITY,
  activityOf,
  db,
  isVisitStatus,
  settingKeys,
  type MinistryLog,
  type Person,
  type Status,
  type VisitStatus,
} from '../db';
import { prevMonth, todayISO } from './time';

export type PersonFields = Omit<Person, 'id' | 'createdAt' | 'updatedAt'>;

export interface PhotoChanges {
  removeIds: number[];
  add: Blob[];
}

/**
 * Record that a person's status was set today.
 * A second change on the same day replaces the first, so same-day corrections don't double-count.
 * Must be called inside a transaction that includes db.statusEvents.
 */
async function recordStatus(personId: number, status: Status) {
  const date = todayISO();
  await db.statusEvents.where({ personId, date }).delete();
  await db.statusEvents.add({ personId, status, date, createdAt: Date.now() });
}

/**
 * Turn today's visit for a person on or off. Only one visit per person per day; if it's already
 * on, it takes the person's current status (e.g. RV changed to Study the same day).
 * Must be called inside a transaction that includes db.visits.
 */
async function setVisitedToday(personId: number, status: VisitStatus, on: boolean) {
  const date = todayISO();
  const today = db.visits.where({ personId, date });
  if (!on) return today.delete();
  if (await today.count()) return today.modify({ status });
  await db.visits.add({ personId, status, date, createdAt: Date.now() });
}

/** Has a visit been logged for this person today? (Resets automatically the next day.) */
export async function isVisitedToday(personId: number) {
  return (await db.visits.where({ personId, date: todayISO() }).count()) > 0;
}

async function applyPhotos(personId: number, { removeIds, add }: PhotoChanges) {
  if (removeIds.length) await db.photos.bulkDelete(removeIds);
  if (add.length) {
    const now = Date.now();
    await db.photos.bulkAdd(add.map((blob, i) => ({ personId, blob, createdAt: now + i })));
  }
}

/**
 * Create (id undefined) or update a person. Returns the person's id.
 * visited: the "Visited" switch. Only applied when the status is RV or Study; leave it
 * undefined to keep today's visit as it is.
 */
export function savePerson(
  id: number | undefined,
  fields: PersonFields,
  photos: PhotoChanges,
  previousStatus?: Status,
  visited?: boolean,
) {
  return db.transaction('rw', [db.people, db.photos, db.statusEvents, db.visits], async () => {
    const now = Date.now();
    let personId: number;
    if (id) {
      await db.people.update(id, { ...fields, updatedAt: now });
      personId = id;
    } else {
      personId = await db.people.add({ ...fields, createdAt: now, updatedAt: now });
    }
    await applyPhotos(personId, photos);
    if (fields.status && (!id || fields.status !== previousStatus)) {
      await recordStatus(personId, fields.status);
    }
    if (isVisitStatus(fields.status) && visited !== undefined) {
      await setVisitedToday(personId, fields.status, visited);
    }
    return personId;
  });
}

/** Inactive → New, keeping all other details. */
export function activatePerson(id: number) {
  return db.transaction('rw', [db.people, db.statusEvents], async () => {
    await db.people.update(id, { status: 'New', updatedAt: Date.now() });
    await recordStatus(id, 'New');
  });
}

/** Delete a person with their photos, status history and visits. */
export function deletePerson(id: number) {
  return db.transaction('rw', [db.people, db.statusEvents, db.photos, db.visits], async () => {
    await db.people.delete(id);
    await db.statusEvents.where({ personId: id }).delete();
    await db.visits.where({ personId: id }).delete();
    await db.photos.where({ personId: id }).delete();
  });
}

/* ---------- monthly numbers ---------- */

/** Ministry minutes for a month "YYYY-MM": logged entries plus any manual correction. */
export async function ministryForMonth(month: string) {
  const [logs, adjust] = await Promise.all([
    db.ministryLogs.where('date').startsWith(month).sortBy('createdAt'),
    db.settings.get(settingKeys.totalAdjust(month)),
  ]);
  const logged = logs.reduce((sum, l) => sum + l.minutes, 0);
  const adjustMin = adjust?.value ?? 0;
  return { logs, logged, adjustMin, total: logged + adjustMin };
}

/* ---------- activities ---------- */

export const CORRECTION = 'Total correction';

export interface ActivityMinutes {
  activity: string;
  minutes: number;
}

/**
 * Minutes per activity: Ministry first, then the most time first.
 * A manual "Edit total" correction is listed last as its own line, so the lines add up to the total.
 */
export function activityBreakdown(logs: MinistryLog[], adjustMin = 0): ActivityMinutes[] {
  const sums = new Map<string, number>();
  for (const l of logs) sums.set(activityOf(l), (sums.get(activityOf(l)) ?? 0) + l.minutes);
  const rows = [...sums].map(([activity, minutes]) => ({ activity, minutes }));
  rows.sort((a, b) =>
    a.activity === DEFAULT_ACTIVITY ? -1 : b.activity === DEFAULT_ACTIVITY ? 1 : b.minutes - a.minutes,
  );
  if (adjustMin) rows.push({ activity: CORRECTION, minutes: adjustMin });
  return rows;
}

/** Tidy a typed activity name (first letter capital); reuse an existing name if it only differs in capitals or spaces. */
export function normalizeActivity(name: string, existing: string[]) {
  const clean = name.trim().replace(/\s+/g, ' ');
  const match = existing.find((e) => e.toLowerCase() === clean.toLowerCase());
  return match ?? clean.charAt(0).toUpperCase() + clean.slice(1); // "hospital visit" → "Hospital visit"
}

/** Activity names for the dropdown: the built-in ones, then the user's own (A–Z). */
export async function activityNames() {
  const used = new Set((await db.ministryLogs.toArray()).map(activityOf));
  const own = [...used]
    .filter((a) => !DEFAULT_ACTIVITIES.some((d) => d.toLowerCase() === a.toLowerCase()))
    .sort((a, b) => a.localeCompare(b));
  return [...DEFAULT_ACTIVITIES, ...own];
}

/**
 * How many RV / Study visits ("Visited" switch) were logged during a month "YYYY-MM".
 * Every visit counts (Ana 3 + Lena 1 = 4); a person can only have one visit per day.
 */
export async function visitCountsForMonth(month: string) {
  const visits = await db.visits.where('date').startsWith(month).toArray();
  const count = (status: VisitStatus) => visits.filter((v) => v.status === status).length;
  return { rv: count('RV'), study: count('Study') };
}

export interface MonthReport {
  month: string; // "YYYY-MM"
  minutes: number; // all activities plus that month's correction
  studies: number; // Study visits
  activities: ActivityMinutes[];
}

/**
 * Every month from the first one with any data up to `current`, newest first, plus the overall total.
 * Months in between with no data are listed with zeros.
 */
export async function allMonthlyReports(current: string) {
  const [logs, visits, settings] = await Promise.all([
    db.ministryLogs.toArray(),
    db.visits.toArray(),
    db.settings.toArray(),
  ]);
  const logsByMonth = new Map<string, MinistryLog[]>();
  const adjust = new Map<string, number>();
  const studies = new Map<string, number>();

  for (const l of logs) {
    const m = l.date.slice(0, 7);
    logsByMonth.set(m, [...(logsByMonth.get(m) ?? []), l]);
  }
  const adjustPrefix = settingKeys.totalAdjust('');
  for (const s of settings) {
    if (s.key.startsWith(adjustPrefix) && s.value) adjust.set(s.key.slice(adjustPrefix.length), s.value);
  }
  for (const v of visits) {
    if (v.status === 'Study') studies.set(v.date.slice(0, 7), (studies.get(v.date.slice(0, 7)) ?? 0) + 1);
  }

  const first = [...logsByMonth.keys(), ...adjust.keys(), ...studies.keys(), current].sort()[0];
  const months: MonthReport[] = [];
  for (let m = current; m >= first; m = prevMonth(m)) {
    const monthLogs = logsByMonth.get(m) ?? [];
    const adjustMin = adjust.get(m) ?? 0;
    months.push({
      month: m,
      minutes: monthLogs.reduce((sum, l) => sum + l.minutes, 0) + adjustMin,
      studies: studies.get(m) ?? 0,
      activities: activityBreakdown(monthLogs, adjustMin),
    });
  }
  const inRange = logs.filter((l) => l.date.slice(0, 7) >= first && l.date.slice(0, 7) <= current);
  const totalAdjust = months.reduce((sum, r) => sum + (adjust.get(r.month) ?? 0), 0);
  const total = {
    minutes: months.reduce((sum, r) => sum + r.minutes, 0),
    studies: months.reduce((sum, r) => sum + r.studies, 0),
    activities: activityBreakdown(inRange, totalAdjust),
  };
  return { months, total };
}
