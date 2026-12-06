import { describe, expect, it } from 'vitest';
import type { Workbook } from '../types';
import { hydrateDay, recordDay } from './dayAttendance';
import { attendanceFor } from './insights';
import { adoptStudentIds, asStored, formerStudentId, historyByName, historyPeople, historyToIds, rekeyHistory, rosterOf, trackLeft, withLeft } from './studentHistory';

/** A register: [id, name, status]. An empty id is a row that has not been given one yet. */
function register(rows: [string, string, string?][], left?: Workbook['left']): Workbook {
  return {
    fileName: '6A.xlsx',
    classLabel: '6A',
    isDemo: false,
    sheets: [
      {
        name: 'Attendance',
        columns: ['Roll_No', 'Student_Name', 'Status', 'Student_ID'],
        rows: rows.map(([id, name, status], i) => ({ Roll_No: String(i + 1).padStart(2, '0'), Student_Name: name, Status: status ?? '', Student_ID: id || null })),
      },
    ],
    ...(left ? { left } : {}),
  };
}

const D1 = '2026-12-01';
const D2 = '2026-12-02';

describe('attendance history is stored by Student_ID', () => {
  it('a day is saved under each student’s ID and loaded back by it', () => {
    const wb = register([['S1', 'Asha', 'Absent'], ['S2', 'Ravi', 'Present']]);
    const history = recordDay(asStored({}), wb, D1);
    expect(history[D1]).toEqual({ S1: 'Absent', S2: 'Present' });
    const blank = register([['S1', 'Asha'], ['S2', 'Ravi']]);
    expect(hydrateDay(blank, history, D1).sheets[0].rows.map((r) => r.Status)).toEqual(['Absent', 'Present']);
  });

  it('a rename changes nothing in the history: the student keeps every day', () => {
    const history = recordDay(asStored({}), register([['S1', 'Asha', 'Absent'], ['S2', 'Ravi', 'Present']]), D1);
    const renamed = register([['S1', 'Asha Rao'], ['S2', 'Ravi']]);
    expect(historyByName(history, renamed)[D1]).toEqual({ 'Asha Rao': 'Absent', Ravi: 'Present' });
    expect(attendanceFor('Asha Rao', historyByName(history, renamed), D2).absent).toBe(1);
  });

  it('a new student who takes a former student’s name starts with no history', () => {
    const before = register([['S1', 'Asha', 'Absent'], ['S2', 'Ravi', 'Absent']]);
    const history = recordDay(asStored({}), before, D1);
    // Ravi leaves; later another Ravi joins.
    const after = trackLeft(register([['S1', 'Asha'], ['S9', 'Ravi']]), rosterOf(before));
    expect(after.left).toEqual({ S2: { name: 'Ravi', roll: '02' } });
    expect(historyByName(history, after)[D1]).toEqual({ Asha: 'Absent' });
    expect(attendanceFor('Ravi', historyByName(history, after), D2).absent).toBe(0);
  });

  it('re-saving a day keeps the mark of a student who has since left', () => {
    const before = register([['S1', 'Asha', 'Absent'], ['S2', 'Ravi', 'Absent']]);
    const history = recordDay(asStored({}), before, D1);
    const after = trackLeft(register([['S1', 'Asha', 'Present']]), rosterOf(before));
    expect(recordDay(history, after, D1)[D1]).toEqual({ S1: 'Present', S2: 'Absent' });
    // With every current mark cleared the day still holds the leaver's record.
    expect(recordDay(history, trackLeft(register([['S1', 'Asha', '']]), rosterOf(before)), D1)[D1]).toEqual({ S2: 'Absent' });
  });

  it('remembers a leaver only when they have days, and forgets them when they are back (undo)', () => {
    const before = register([['S1', 'Asha'], ['S2', 'Ravi']]);
    const without = register([['S1', 'Asha']]);
    expect(trackLeft(without, rosterOf(before), () => false)).toBe(without);
    const gone = trackLeft(without, rosterOf(before), (key) => key === 'S2');
    expect(Object.keys(gone.left ?? {})).toEqual(['S2']);
    const back = trackLeft({ ...before, left: gone.left }, rosterOf(gone));
    expect(back.left).toBeUndefined();
    // Nothing to do: the same object comes back.
    expect(trackLeft(before, rosterOf(before))).toBe(before);
  });
});

describe('histories from older versions, other phones and Excel files', () => {
  it('a name-keyed history moves onto IDs; a name that is no longer in the register is kept as a former student', () => {
    const wb = register([['S1', 'Asha'], ['S2', 'Ravi Kumar']]);
    const old = { [D1]: { Asha: 'Absent' as const, 'ravi kumar': 'Present' as const, Meena: 'Absent' as const } };
    const out = historyToIds(old, wb);
    const meena = formerStudentId('Meena');
    expect(out.history[D1]).toEqual({ S1: 'Absent', S2: 'Present', [meena]: 'Absent' });
    expect(out.workbook.left).toEqual({ [meena]: { name: 'Meena' } });
    // A later student called Meena does not get those days.
    const later = register([['S1', 'Asha'], ['S2', 'Ravi Kumar'], ['S7', 'Meena']], out.workbook.left);
    expect(historyByName(out.history, later)[D1]).toEqual({ Asha: 'Absent', 'Ravi Kumar': 'Present' });
    // Running it again changes nothing.
    const again = historyToIds(out.history, out.workbook);
    expect(again.history).toBe(out.history);
    expect(again.workbook).toBe(out.workbook);
  });

  it('a mark already stored under the ID is not overwritten by an old one under the name', () => {
    const wb = register([['S1', 'Asha']]);
    const out = historyToIds({ [D1]: { S1: 'Present' as const, Asha: 'Absent' as const } }, wb);
    expect(out.history[D1]).toEqual({ S1: 'Present' });
  });

  it('a plain register that replaces a class keeps each student’s ID by name', () => {
    const existing = register([['S1', 'Asha'], ['S2', 'Ravi']]);
    const plain = register([['', 'ravi'], ['', 'Asha'], ['', 'Meena']]);
    const ids = adoptStudentIds(plain, existing).sheets[0].rows.map((r) => r.Student_ID);
    expect(ids).toEqual(['S2', 'S1', null]);
  });

  it('two phones that each gave a student an ID agree by name when their copies meet', () => {
    const mine = register([['M1', 'Asha'], ['M2', 'Ravi']]);
    const school = register([['S1', 'Asha'], ['S2', 'Ravi']]);
    const moved = rekeyHistory(asStored({ [D1]: { M1: 'Absent', M2: 'Present' } }), mine, school);
    expect(moved[D1]).toEqual({ S1: 'Absent', S2: 'Present' });
    // Same IDs on both sides: nothing to move.
    const same = asStored({ [D1]: { S1: 'Absent' as const } });
    expect(rekeyHistory(same, school, school)).toBe(same);
  });

  it('names former students for the backup', () => {
    const wb = withLeft(register([['S1', 'Asha']]), { S2: { name: 'Ravi', roll: '02' }, S1: { name: 'ignored: still in the register' } });
    expect([...historyPeople(wb)]).toEqual([
      ['S2', { name: 'Ravi', roll: '02', left: true }],
      ['S1', { name: 'Asha', roll: '01', left: false }],
    ]);
  });
});
