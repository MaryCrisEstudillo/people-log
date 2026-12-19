import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db, settingKeys, visitsFromStatusEvents } from '../../db';
import {
  activatePerson,
  activityBreakdown,
  activityNames,
  deleteActivityName,
  allMonthlyReports,
  normalizeActivity,
  ownActivityNames,
  saveActivityName,
  deletePerson,
  isVisitedToday,
  ministryForMonth,
  savePerson,
  visitCountsForMonth,
} from '../records';
import type { PersonFields } from '../records';

const noPhotos = { removeIds: [], add: [] };
const fields = (name: string, status: PersonFields['status'] = 'New'): PersonFields => ({
  name,
  status,
  gender: '',
  contact: '',
  date: '2026-11-01',
  availability: '',
  address: '',
  latestTopic: '',
  publication: '',
});

/** Pretend it's this local day. */
const onDay = (iso: string) => vi.setSystemTime(new Date(`${iso}T10:00:00`));

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  await Promise.all(db.tables.map((t) => t.clear()));
});
afterEach(() => vi.useRealTimers());

describe('Visited switch and monthly RV / Study counts', () => {
  it('matches the Ana / Lena / Sheila scenario (RV 2, Study 2)', async () => {
    onDay('2026-11-01');
    const ana = await savePerson(undefined, fields('Ana'), noPhotos);
    const lena = await savePerson(undefined, fields('Lena'), noPhotos);

    onDay('2026-11-03');
    await savePerson(ana, fields('Ana', 'RV'), noPhotos, 'New', true);
    await savePerson(lena, fields('Lena', 'RV'), noPhotos, 'New', true);

    onDay('2026-11-06');
    await savePerson(ana, fields('Ana', 'Study'), noPhotos, 'RV', true);
    await savePerson(undefined, fields('Sheila', 'Study'), noPhotos, undefined, true);

    expect(await visitCountsForMonth('2026-11')).toEqual({ rv: 2, study: 2 });
    expect(await visitCountsForMonth('2026-12')).toEqual({ rv: 0, study: 0 });
  });

  it('a person from last month counts again this month when Visited is on', async () => {
    onDay('2026-11-20');
    const ana = await savePerson(undefined, fields('Ana', 'Study'), noPhotos, undefined, true);
    const lena = await savePerson(undefined, fields('Lena', 'RV'), noPhotos, undefined, true);

    onDay('2026-12-05');
    expect(await visitCountsForMonth('2026-12')).toEqual({ rv: 0, study: 0 }); // not visited yet
    await savePerson(ana, fields('Ana', 'Study'), noPhotos, 'Study', true);
    await savePerson(lena, fields('Lena', 'RV'), noPhotos, 'RV', true);
    expect(await visitCountsForMonth('2026-12')).toEqual({ rv: 1, study: 1 });
    expect(await visitCountsForMonth('2026-11')).toEqual({ rv: 1, study: 1 }); // last month unchanged
  });

  it('stays on all day, turns off the next day', async () => {
    onDay('2026-12-05');
    const id = await savePerson(undefined, fields('Ana', 'RV'), noPhotos, undefined, true);
    expect(await isVisitedToday(id)).toBe(true);
    // Editing later the same day keeps it on and adds no second visit
    await savePerson(id, { ...fields('Ana', 'RV'), address: 'Poblacion' }, noPhotos, 'RV', true);
    expect(await db.visits.count()).toBe(1);

    onDay('2026-12-06');
    expect(await isVisitedToday(id)).toBe(false);
  });

  it('switching off the same day removes the mistake', async () => {
    onDay('2026-12-05');
    const id = await savePerson(undefined, fields('Ana', 'Study'), noPhotos, undefined, true);
    await savePerson(id, fields('Ana', 'Study'), noPhotos, 'Study', false);
    expect(await visitCountsForMonth('2026-12')).toEqual({ rv: 0, study: 0 });
  });

  it('RV changed to Study the same day counts as a Study only', async () => {
    onDay('2026-12-05');
    const id = await savePerson(undefined, fields('Ana', 'RV'), noPhotos, undefined, true);
    await savePerson(id, fields('Ana', 'Study'), noPhotos, 'RV', true);
    expect(await visitCountsForMonth('2026-12')).toEqual({ rv: 0, study: 1 });
  });

  it('counts every visit: Ana 3 + Lena 1 = 4 Studies', async () => {
    onDay('2026-12-03');
    const ana = await savePerson(undefined, fields('Ana', 'Study'), noPhotos, undefined, true);
    onDay('2026-12-05');
    await savePerson(undefined, fields('Lena', 'Study'), noPhotos, undefined, true);
    onDay('2026-12-10');
    await savePerson(ana, fields('Ana', 'Study'), noPhotos, 'Study', true);
    onDay('2026-12-17');
    await savePerson(ana, fields('Ana', 'Study'), noPhotos, 'Study', true);
    await savePerson(ana, { ...fields('Ana', 'Study'), address: 'Poblacion' }, noPhotos, 'Study', true); // same day again
    expect(await visitCountsForMonth('2026-12')).toEqual({ rv: 0, study: 4 });
  });

  it('ignores the switch for New', async () => {
    onDay('2026-12-05');
    await savePerson(undefined, fields('Bea', 'New'), noPhotos, undefined, true);
    expect(await db.visits.count()).toBe(0);
  });

  it('changing status without the switch does not count', async () => {
    onDay('2026-12-05');
    const id = await savePerson(undefined, fields('Ana', 'RV'), noPhotos, undefined, false);
    await savePerson(id, fields('Ana', 'Study'), noPhotos, 'RV', false);
    expect(await visitCountsForMonth('2026-12')).toEqual({ rv: 0, study: 0 });
  });

  it('a same-day status correction keeps one status event', async () => {
    onDay('2026-11-06');
    const id = await savePerson(undefined, fields('Mistake', 'RV'), noPhotos);
    await savePerson(id, fields('Mistake', 'New'), noPhotos, 'RV');
    expect((await db.statusEvents.toArray()).map((e) => e.status)).toEqual(['New']);
  });

  it('saving without changing status adds no status event', async () => {
    onDay('2026-11-03');
    const id = await savePerson(undefined, fields('Ana', 'RV'), noPhotos);
    onDay('2026-11-04');
    await savePerson(id, { ...fields('Ana', 'RV'), address: 'Poblacion' }, noPhotos, 'RV');
    expect(await db.statusEvents.count()).toBe(1);
  });

  it('old "set to RV / Study" history turns into visits, one per person per day', () => {
    const visits = visitsFromStatusEvents([
      { personId: 1, status: 'RV', date: '2026-11-06', createdAt: 1 },
      { personId: 1, status: 'Study', date: '2026-11-06', createdAt: 2 },
      { personId: 2, status: 'New', date: '2026-11-06', createdAt: 3 },
      { personId: 3, status: 'RV', date: '2026-11-09', createdAt: 4 },
    ]);
    expect(visits.map((v) => [v.personId, v.status, v.date])).toEqual([
      [1, 'Study', '2026-11-06'],
      [3, 'RV', '2026-11-09'],
    ]);
  });

  it('delete removes visits too', async () => {
    onDay('2026-12-05');
    const id = await savePerson(undefined, fields('Ana', 'Study'), noPhotos, undefined, true);
    await deletePerson(id);
    expect(await db.visits.count()).toBe(0);
  });
});

describe('activate / delete', () => {
  it('activate sets Inactive back to New and keeps details', async () => {
    onDay('2026-11-07');
    const id = await savePerson(undefined, { ...fields('Bea'), address: 'Calutan' }, noPhotos);
    await savePerson(id, { ...fields('Bea', 'Inactive'), address: 'Calutan' }, noPhotos, 'New');
    await activatePerson(id);
    const bea = await db.people.get(id);
    expect(bea?.status).toBe('New');
    expect(bea?.address).toBe('Calutan');
  });

  it('delete removes the person, their photos and status history', async () => {
    onDay('2026-11-07');
    const id = await savePerson(undefined, fields('Temp', 'Study'), {
      removeIds: [],
      add: [new Blob(['a']), new Blob(['b'])],
    });
    expect(await db.photos.count()).toBe(2);
    await deletePerson(id);
    expect(await db.people.count()).toBe(0);
    expect(await db.photos.count()).toBe(0);
    expect(await db.statusEvents.count()).toBe(0);
  });

  it('photo changes remove and add in one save', async () => {
    onDay('2026-11-07');
    const id = await savePerson(undefined, fields('Ana'), { removeIds: [], add: [new Blob(['1']), new Blob(['2'])] });
    const [first] = await db.photos.where({ personId: id }).sortBy('createdAt');
    await savePerson(id, fields('Ana'), { removeIds: [first.id!], add: [new Blob(['3'])] }, 'New');
    expect(await db.photos.where({ personId: id }).count()).toBe(2);
  });
});

describe('ministry total', () => {
  it('sums the month, applies the correction, and ignores other months', async () => {
    await db.ministryLogs.bulkAdd([
      { date: '2026-10-31', minutes: 600, createdAt: 1 },
      { date: '2026-11-03', minutes: 90, createdAt: 2 },
      { date: '2026-11-04', minutes: 120, createdAt: 3 },
    ]);
    expect((await ministryForMonth('2026-11')).total).toBe(210); // 3h 30m

    await db.settings.put({ key: settingKeys.totalAdjust('2026-11'), value: -30 });
    expect((await ministryForMonth('2026-11')).total).toBe(180);
    expect((await ministryForMonth('2026-12')).total).toBe(0); // monthly reset
  });
});

describe('notes', () => {
  it('saves long notes in full, with line breaks', async () => {
    onDay('2026-12-18');
    const notes = 'Line one\nLine two\n' + 'x'.repeat(20000);
    const id = await savePerson(undefined, { ...fields('Ana'), notes }, noPhotos);
    expect((await db.people.get(id))?.notes).toBe(notes);
  });
});

describe('all reports', () => {
  it('lists every month from the first with data to now, with the overall total', async () => {
    await db.ministryLogs.bulkAdd([
      { date: '2026-09-10', minutes: 120, createdAt: 1 },
      { date: '2026-11-03', minutes: 150, createdAt: 2 },
      { date: '2026-12-03', minutes: 90, createdAt: 3 },
    ]);
    await db.settings.put({ key: settingKeys.totalAdjust('2026-11'), value: 30 });
    await db.visits.bulkAdd([
      { personId: 1, status: 'Study', date: '2026-11-06', createdAt: 1 },
      { personId: 1, status: 'Study', date: '2026-12-03', createdAt: 2 },
      { personId: 2, status: 'Study', date: '2026-12-05', createdAt: 3 },
      { personId: 3, status: 'RV', date: '2026-12-05', createdAt: 4 },
    ]);
    const { months, total } = await allMonthlyReports('2026-12');
    expect(months.map(({ month, minutes, studies }) => ({ month, minutes, studies }))).toEqual([
      { month: '2026-12', minutes: 90, studies: 2 },
      { month: '2026-11', minutes: 180, studies: 1 },
      { month: '2026-10', minutes: 0, studies: 0 },
      { month: '2026-09', minutes: 120, studies: 0 },
    ]);
    expect(total.minutes).toBe(390);
    expect(total.studies).toBe(3);
  });

  it('with no data shows just this month', async () => {
    const { months } = await allMonthlyReports('2026-12');
    expect(months).toEqual([{ month: '2026-12', minutes: 0, studies: 0, activities: [] }]);
  });
});

describe('activities', () => {
  it('old entries without an activity count as Ministry; breakdown adds up to the total', async () => {
    await db.ministryLogs.bulkAdd([
      { date: '2026-12-01', minutes: 60, createdAt: 1 }, // older entry, no activity
      { date: '2026-12-02', minutes: 120, activity: 'Construction volunteer', createdAt: 2 },
      { date: '2026-12-03', minutes: 30, activity: 'Ministry', createdAt: 3 },
      { date: '2026-12-04', minutes: 240, activity: 'Cart witnessing', createdAt: 4 },
    ]);
    await db.settings.put({ key: settingKeys.totalAdjust('2026-12'), value: -15 });
    const { logs, adjustMin, total } = await ministryForMonth('2026-12');
    expect(total).toBe(435); // every activity counts toward the total
    const rows = activityBreakdown(logs, adjustMin);
    expect(rows).toEqual([
      { activity: 'Ministry', minutes: 90 },
      { activity: 'Cart witnessing', minutes: 240 },
      { activity: 'Construction volunteer', minutes: 120 },
      { activity: 'Total correction', minutes: -15 },
    ]);
    expect(rows.reduce((sum, r) => sum + r.minutes, 0)).toBe(total);
  });

  it('own activity names join the list once, built-in ones first', async () => {
    await db.ministryLogs.bulkAdd([
      { date: '2026-12-01', minutes: 60, activity: 'Hospital visit', createdAt: 1 },
      { date: '2026-12-02', minutes: 60, activity: 'Hospital visit', createdAt: 2 },
      { date: '2026-12-02', minutes: 60, activity: 'Cart witnessing', createdAt: 3 },
    ]);
    expect(await activityNames()).toEqual(['Ministry', 'Cart witnessing', 'Construction volunteer', 'Hospital visit']);
  });

  it('a typed name reuses an existing one that differs only in capitals or spaces', () => {
    const list = ['Ministry', 'Cart witnessing'];
    expect(normalizeActivity('  cart   WITNESSING ', list)).toBe('Cart witnessing');
    expect(normalizeActivity('  Kingdom Hall  cleaning ', list)).toBe('Kingdom Hall cleaning');
    expect(normalizeActivity('hospital visit', list)).toBe('Hospital visit');
    expect(normalizeActivity('   ', list)).toBe('');
  });

  it('all reports carry the breakdown per month and overall', async () => {
    await db.ministryLogs.bulkAdd([
      { date: '2026-11-05', minutes: 60, createdAt: 1 },
      { date: '2026-12-02', minutes: 120, activity: 'Construction volunteer', createdAt: 2 },
      { date: '2026-12-03', minutes: 30, activity: 'Ministry', createdAt: 3 },
    ]);
    const { months, total } = await allMonthlyReports('2026-12');
    expect(months[0].activities).toEqual([
      { activity: 'Ministry', minutes: 30 },
      { activity: 'Construction volunteer', minutes: 120 },
    ]);
    expect(total.activities).toEqual([
      { activity: 'Ministry', minutes: 90 },
      { activity: 'Construction volunteer', minutes: 120 },
    ]);
  });
});

describe('saving an activity name without time', () => {
  it('a saved name shows in the list right away, once, tidied', async () => {
    expect(await saveActivityName('  bethel   tour ')).toBe('Bethel tour');
    expect(await saveActivityName('BETHEL TOUR')).toBe('Bethel tour'); // no duplicate
    expect(await saveActivityName('cart witnessing')).toBe('Cart witnessing'); // built-in, not stored
    expect(await saveActivityName('   ')).toBe('');
    expect(await db.activities.count()).toBe(1);
    expect(await activityNames()).toEqual(['Ministry', 'Cart witnessing', 'Construction volunteer', 'Bethel tour']);
  });

  it('a saved name stays in the list after its time entry is removed', async () => {
    await saveActivityName('Hospital visit');
    const id = await db.ministryLogs.add({ date: '2026-12-18', minutes: 60, activity: 'Hospital visit', createdAt: 1 });
    await db.ministryLogs.delete(id);
    expect(await activityNames()).toContain('Hospital visit');
  });
});

describe('deleting your own activity names', () => {
  it('removes the name from the list even if past entries used it; reports keep it', async () => {
    await saveActivityName('Hospital visit');
    await db.ministryLogs.add({ date: '2026-12-18', minutes: 60, activity: 'Hospital visit', createdAt: 1 });
    expect(await ownActivityNames()).toEqual(['Hospital visit']);

    await deleteActivityName('Hospital visit');
    expect(await activityNames()).toEqual(['Ministry', 'Cart witnessing', 'Construction volunteer']);
    const { months } = await allMonthlyReports('2026-12');
    expect(months[0].activities).toEqual([{ activity: 'Hospital visit', minutes: 60 }]);
  });

  it('typing the name again brings it back, with its original spelling', async () => {
    await saveActivityName('Hospital visit');
    await deleteActivityName('Hospital visit');
    expect(await saveActivityName('hospital VISIT')).toBe('Hospital visit');
    expect(await ownActivityNames()).toEqual(['Hospital visit']);
  });

  it('built-in names cannot be deleted', async () => {
    await deleteActivityName('Cart witnessing');
    expect(await activityNames()).toContain('Cart witnessing');
    expect(await db.activities.count()).toBe(0);
  });
});
