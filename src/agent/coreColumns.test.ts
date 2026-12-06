import { describe, expect, it } from 'vitest';
import { coreColumns } from './schema';
import { DEMO_CLASSES, buildDemoWorkbook } from '../data/demoClasses';

describe('coreColumns (SF-28: the columns a tap must not delete or rename)', () => {
  const c = DEMO_CLASSES.find((x) => x.label === '6A')!;
  const wb = buildDemoWorkbook('6A', c.names, new Date(2026, 11, 7));
  const sheet = (name: string) => wb.sheets.find((s) => s.name === name)!;

  it('protects the attendance name and status columns', () => {
    expect(coreColumns(sheet('Attendance'))).toEqual(expect.arrayContaining(['Student_Name', 'Status']));
  });
  it('protects the meal count', () => {
    expect(coreColumns(sheet('MDM_Log'))).toContain('MDM_Count');
  });
  it('leaves extra columns (e.g. a phone column) deletable', () => {
    expect(coreColumns(sheet('Attendance'))).not.toContain('Parent_Phone');
  });
});
