import Dexie, { type Table } from 'dexie';
import { isoFromTs } from './lib/time';

/* ---------- constants ---------- */

export const STATUSES = ['New', 'RV', 'Study', 'Inactive'] as const;
export const GENDERS = ['Female', 'Male', 'Child'] as const;
export const MAX_PHOTOS = 4;
export const DEFAULT_GOAL_MIN = 30 * 60;
/** Built-in activities for time entries. Users can add their own names too. */
export const DEFAULT_ACTIVITIES = ['Ministry', 'Cart witnessing', 'Construction volunteer'];
export const DEFAULT_ACTIVITY = 'Ministry';

export type Status = (typeof STATUSES)[number];
export type Gender = (typeof GENDERS)[number];

/* ---------- tables ---------- */

export interface Person {
  id?: number;
  name: string;
  status?: Status;
  gender?: Gender | '';
  contact?: string; // digits only
  date: string; // YYYY-MM-DD
  availability: string;
  address: string;
  latestTopic: string;
  publication: string;
  notes?: string; // free text, no length limit
  createdAt: number;
  updatedAt: number;
}

/** One time entry (stored in minutes). Every activity counts toward the Hours total and goal. */
export interface MinistryLog {
  id?: number;
  date: string; // YYYY-MM-DD (local)
  minutes: number;
  activity?: string; // missing on older entries = "Ministry"
  createdAt: number;
}

export const activityOf = (log: MinistryLog) => log.activity || DEFAULT_ACTIVITY;

/** A status was set on a person (on create, or when changed). Status history. */
export interface StatusEvent {
  id?: number;
  personId: number;
  status: Status;
  date: string; // YYYY-MM-DD (local)
  createdAt: number;
}

/** Statuses that the "Visited" switch counts. */
export type VisitStatus = Extract<Status, 'RV' | 'Study'>;
export const isVisitStatus = (s: Status | undefined): s is VisitStatus => s === 'RV' || s === 'Study';

/** A visit with a person on a day ("Visited" switch). Study visits drive the monthly Studies count. */
export interface VisitLog {
  id?: number;
  personId: number;
  status: VisitStatus; // the person's status when visited
  date: string; // YYYY-MM-DD (local)
  createdAt: number;
}

/**
 * An activity name the user added themselves ("+ New activity…").
 * hidden: deleted from the dropdown in "Manage activities…"; past time entries keep the name.
 */
export interface ActivityName {
  name: string;
  hidden?: boolean;
}

/** A photo attached to a person (max 4 each). */
export interface Photo {
  id?: number;
  personId: number;
  blob: Blob;
  createdAt: number;
}

/** Simple key/value number settings (goal, monthly total corrections). */
export interface Setting {
  key: string;
  value: number;
}

export const settingKeys = {
  goal: 'goalMin',
  totalAdjust: (month: string) => `totalAdjustMin:${month}`,
};

/* ---------- database ---------- */

class AppDB extends Dexie {
  people!: Table<Person, number>;
  ministryLogs!: Table<MinistryLog, number>;
  settings!: Table<Setting, string>;
  statusEvents!: Table<StatusEvent, number>;
  photos!: Table<Photo, number>;
  visits!: Table<VisitLog, number>;
  activities!: Table<ActivityName, string>;

  constructor() {
    super('peopleLogDB');
    // Never edit an old version — add a new one. Existing phones upgrade step by step.
    this.version(1).stores({ people: '++id, name, date, updatedAt' });
    this.version(2).stores({
      people: '++id, name, date, updatedAt',
      ministryLogs: '++id, date',
      settings: 'key',
    });
    this.version(3)
      .stores({
        people: '++id, name, date, updatedAt',
        ministryLogs: '++id, date',
        settings: 'key',
        statusEvents: '++id, personId, date, [personId+date]',
      })
      .upgrade(async (tx) => {
        const people: Person[] = await tx.table('people').toArray();
        await tx.table('statusEvents').bulkAdd(statusEventsFromPeople(people));
      });
    this.version(4).stores({
      people: '++id, name, date, updatedAt',
      ministryLogs: '++id, date',
      settings: 'key',
      statusEvents: '++id, personId, date, [personId+date]',
      photos: '++id, personId',
    });
    this.version(5)
      .stores({
        people: '++id, name, date, updatedAt',
        ministryLogs: '++id, date',
        settings: 'key',
        statusEvents: '++id, personId, date, [personId+date]',
        photos: '++id, personId',
        visits: '++id, personId, date, [personId+date]',
      })
      .upgrade(async (tx) => {
        // Keep past months' RV and Study numbers: every earlier "set to RV/Study" becomes a visit
        const events: StatusEvent[] = await tx.table('statusEvents').toArray();
        await tx.table('visits').bulkAdd(visitsFromStatusEvents(events));
      });
    this.version(6).stores({
      people: '++id, name, date, updatedAt',
      ministryLogs: '++id, date',
      settings: 'key',
      statusEvents: '++id, personId, date, [personId+date]',
      photos: '++id, personId',
      visits: '++id, personId, date, [personId+date]',
      activities: 'name',
    });
  }
}

export const db = new AppDB();

// Ask the browser to keep data even under storage pressure (best effort on iOS)
navigator.storage?.persist?.().catch(() => {});

/** Visits for old data: one per person per day they were set to RV or Study (the later one wins). */
export function visitsFromStatusEvents(events: StatusEvent[]): VisitLog[] {
  const byDay = new Map<string, VisitLog>();
  for (const e of events) {
    if (!isVisitStatus(e.status)) continue;
    byDay.set(`${e.personId}|${e.date}`, {
      personId: e.personId,
      status: e.status,
      date: e.date,
      createdAt: e.createdAt,
    });
  }
  return [...byDay.values()];
}

/** One status event per person, dated their last update (used for upgrades and old backups). */
export function statusEventsFromPeople(people: Person[]): StatusEvent[] {
  return people
    .filter((p) => p.status && p.id)
    .map((p) => ({
      personId: p.id!,
      status: p.status!,
      date: isoFromTs(p.updatedAt),
      createdAt: p.updatedAt,
    }));
}
