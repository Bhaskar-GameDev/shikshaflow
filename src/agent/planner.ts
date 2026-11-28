import { cellKey, SMS_TAB, type CellValue, type SheetData, type SmsLangSetting, type Workbook } from '../types';
import { normalizeDateCell, toDisplayDate, toISODate, toTimestamp } from '../lib/dates';
import { matchName, normName, rosterKey, type RosterEntry } from './fuzzy';
import { inspectWorkbook, normHeader, type SheetSchema } from './schema';
import { composeSms } from './sms';
import {
  SKIP,
  type Ambiguity,
  type Mutation,
  type Plan,
  type PlanFix,
  type PlanWarning,
  type SmsDraft,
  type StagedState,
} from './types';

/**
 * The planner turns a parsed intent into a staged, fully validated plan:
 * which tab, which row, which column, old value -> new value.
 *
 * It is a pure function of (intent + teacher decisions, workbook). Every time
 * the teacher taps a resolution chip or an auto-fix, the plan is rebuilt from
 * scratch, so totals, SMS drafts and warnings can never drift out of step.
 * Nothing in here writes to the workbook.
 */

export interface PlanOptions {
  now: Date;
  smsLang: SmsLangSetting;
}

type Presence = 'P' | 'A' | '?';

function presenceOf(v: CellValue | undefined): Presence {
  const t = String(v ?? '').trim().toLowerCase();
  if (/^(a|ab|absent|leave|l)$/.test(t)) return 'A';
  if (/^(p|present)$/.test(t)) return 'P';
  return '?';
}

/** Writes "P"/"A" into registers that already use single letters, "Present"/"Absent" otherwise. */
function statusVocabulary(sheet: SheetData, column: string): Record<'P' | 'A', string> {
  const values = sheet.rows.map((r) => String(r[column] ?? '').trim()).filter(Boolean);
  if (values.length > 0 && values.every((v) => /^[pa]$/i.test(v))) return { P: 'P', A: 'A' };
  return { P: 'Present', A: 'Absent' };
}

function sameValue(a: CellValue, b: CellValue): boolean {
  return String(a ?? '').trim() === String(b ?? '').trim();
}

function toNumber(v: CellValue | undefined): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : Number(String(v).trim());
  return Number.isFinite(n) ? n : null;
}

function normClass(v: CellValue | undefined): string {
  return String(v ?? '')
    .toLowerCase()
    .replace(/class|[^a-z0-9]/g, '');
}

function titleCase(s: string): string {
  return s.replace(/\b[a-z]/g, (c) => c.toUpperCase());
}

export function buildRoster(sheet: SheetData, schema: SheetSchema): RosterEntry[] {
  const nameCol = schema.cols.name;
  if (!nameCol) return [];
  const roster: RosterEntry[] = [];
  sheet.rows.forEach((row, rowIndex) => {
    const name = String(row[nameCol] ?? '').trim();
    if (!name) return;
    const roll = schema.cols.roll ? String(row[schema.cols.roll] ?? '').trim() : '';
    roster.push({ rowIndex, name, roll, key: rosterKey(name, roll) });
  });
  return roster;
}

function rowLabel(e: RosterEntry): string {
  return e.roll ? `Roll ${e.roll} · ${e.name}` : e.name;
}

function candidateLabel(e: RosterEntry): string {
  return e.roll ? `${e.name} (Roll ${e.roll})` : e.name;
}

const TEST_TAG = /(ut|fa|sa|test|term|unit)_?\d/;

/** Routes a spoken subject + test to the right marks column, refusing to guess across tests. */
function findSubjectColumn(
  columns: string[],
  subject: string | null,
  test: string | null,
): string | null {
  if (columns.length === 0) return null;
  const testKey = test ? test.toLowerCase() : null;
  const squash = (c: string): string => normHeader(c).replace(/_/g, '');
  let pool = columns;
  if (subject) {
    const key = subject.toLowerCase().slice(0, 3);
    pool = columns.filter((c) => normHeader(c).includes(key));
    if (pool.length === 0) return null;
  } else if (columns.length > 1) {
    return null;
  }
  if (testKey) {
    const withTest = pool.filter((c) => squash(c).includes(testKey));
    if (withTest.length > 0) return withTest[0];
    if (pool.some((c) => TEST_TAG.test(normHeader(c)))) return null;
  }
  return pool[0];
}

type Outcome =
  | { status: 'resolved'; entry: RosterEntry; note?: string }
  | { status: 'pending' }
  | { status: 'none' };

export function buildPlan(
  staged: Pick<StagedState, 'intent' | 'resolutions' | 'smsEdits'>,
  workbook: Workbook,
  opts: PlanOptions,
): Plan {
  const { intent, resolutions, smsEdits } = staged;
  const schema = inspectWorkbook(workbook);
  const today = toISODate(opts.now);
  const stamp = toTimestamp(opts.now);
  const cls = workbook.classLabel;

  const mutations = new Map<string, Mutation>();
  const ambiguities: Ambiguity[] = [];
  const warnings: PlanWarning[] = [];

  const sheetByName = (name: string | undefined): SheetData | undefined =>
    name ? workbook.sheets.find((s) => s.name === name) : undefined;

  const warn = (w: PlanWarning): void => {
    if (!warnings.some((x) => x.id === w.id)) warnings.push(w);
  };
  const info = (id: string, title: string, message: string): void =>
    warn({ id, kind: 'info', tone: 'info', title, message, blocking: false, fixes: [] });
  const missingTab = (id: string, what: string): void =>
    warn({
      id,
      kind: 'schema',
      tone: 'red',
      title: `No ${what} tab in this workbook`,
      message: `ShikshaFlow inspected ${workbook.sheets.length} tab(s) and none looks like a ${what} sheet, so that part of the command was not staged.`,
      blocking: false,
      fixes: [],
    });

  /** Stages one cell edit. Returns false when the cell already holds that value. */
  const stage = (
    sheet: SheetData,
    rowIndex: number,
    label: string,
    column: string,
    newValue: CellValue,
    extra: { derived?: boolean; note?: string; flag?: 'range' } = {},
  ): boolean => {
    const isNewRow = rowIndex >= sheet.rows.length;
    const oldValue: CellValue = isNewRow ? null : (sheet.rows[rowIndex][column] ?? null);
    if (isNewRow ? newValue === null || newValue === '' : sameValue(oldValue, newValue)) return false;
    const id = cellKey(sheet.name, rowIndex, column);
    mutations.set(id, {
      id,
      sheet: sheet.name,
      rowIndex,
      isNewRow,
      rowLabel: label,
      column,
      oldValue,
      newValue,
      derived: extra.derived ?? false,
      note: extra.note,
      flag: extra.flag,
    });
    return true;
  };

  /** Fuzzy + phonetic name resolution with ambiguity detection. Never guesses between two students. */
  const resolve = (spoken: string, roster: RosterEntry[], context: string): Outcome => {
    const key = normName(spoken);
    if (!key) return { status: 'none' };
    const shown = titleCase(key);
    const choice = resolutions[key];
    if (choice === SKIP) {
      info(`skip|${key}`, `Skipped “${shown}”`, `No change will be made for “${shown}”.`);
      return { status: 'none' };
    }
    if (choice) {
      const chosenName = choice.split('#')[0];
      const entry = roster.find((r) => r.key === choice) ?? roster.find((r) => normName(r.name) === chosenName);
      if (entry) return { status: 'resolved', entry, note: `You chose ${entry.name} for “${shown}”` };
    }
    const match = matchName(spoken, roster);
    if (match.kind === 'resolved') {
      return {
        status: 'resolved',
        entry: match.entry,
        note: match.exact
          ? undefined
          : `Heard “${shown}” → matched ${match.entry.name} (${match.score >= 0.995 ? 'sounds the same' : `${Math.round(match.score * 100)}% match`})`,
      };
    }
    if (match.kind === 'ambiguous') {
      const existing = ambiguities.find((a) => a.key === key);
      if (existing) {
        if (!existing.contexts.includes(context)) existing.contexts.push(context);
      } else {
        ambiguities.push({
          key,
          spoken: shown,
          contexts: [context],
          reason: match.reason,
          candidates: match.candidates.map((c) => ({
            key: c.entry.key,
            label: candidateLabel(c.entry),
            score: c.score,
          })),
        });
      }
      return { status: 'pending' };
    }
    warn({
      id: `unknown|${key}`,
      kind: 'unknown-name',
      tone: 'red',
      title: `No student matches “${shown}”`,
      message: `Nobody in this workbook sounds like “${shown}”, so nothing was staged for that name. Say the name as written in the register.`,
      blocking: false,
      fixes: [],
    });
    return { status: 'none' };
  };

  const isDiary = intent.diary !== null;
  const isMarks = intent.marks !== null;
  const isAdmin = !isDiary && !isMarks;

  // ── 1. Attendance ────────────────────────────────────────────────────────
  const att = schema.attendance;
  const attSheet = sheetByName(att?.name);
  const statusCol = att?.cols.status;
  const attRoster = att && attSheet ? buildRoster(attSheet, att) : [];
  const rosterSize = attRoster.length;

  const presence = new Map<number, Presence>();
  if (attSheet && statusCol) {
    for (const e of attRoster) presence.set(e.rowIndex, presenceOf(attSheet.rows[e.rowIndex][statusCol]));
  }
  const before = new Map(presence);
  const rowNotes = new Map<number, string>();
  const namedAbsent: RosterEntry[] = [];
  let pendingAbsent = 0;

  const wantsAttendance = intent.absentees.length > 0 || intent.presentNames.length > 0 || intent.allPresent;
  if (wantsAttendance && (!att || !attSheet || !statusCol)) missingTab('no-attendance', 'attendance');

  if (attSheet && statusCol) {
    if (intent.allPresent) for (const e of attRoster) presence.set(e.rowIndex, 'P');
    for (const spoken of intent.absentees) {
      const r = resolve(spoken, attRoster, 'Attendance → Absent');
      if (r.status === 'resolved') {
        presence.set(r.entry.rowIndex, 'A');
        if (!namedAbsent.some((e) => e.key === r.entry.key)) namedAbsent.push(r.entry);
        if (r.note) rowNotes.set(r.entry.rowIndex, r.note);
        if (before.get(r.entry.rowIndex) === 'A') {
          info(`already|${r.entry.key}`, `${r.entry.name} is already marked absent`, 'No change needed in the Attendance tab.');
        }
      } else if (r.status === 'pending') {
        pendingAbsent++;
      }
    }
    for (const spoken of intent.presentNames) {
      const r = resolve(spoken, attRoster, 'Attendance → Present');
      if (r.status === 'resolved') {
        presence.set(r.entry.rowIndex, 'P');
        if (r.note) rowNotes.set(r.entry.rowIndex, r.note);
      }
    }
    // A complete roll call ("2 absent + 10 present = 12") resets everyone else to Present.
    const named = namedAbsent.length + pendingAbsent;
    if (isAdmin && intent.presentCount !== null && rosterSize > 0 && intent.presentCount + named === rosterSize) {
      const namedRows = new Set(namedAbsent.map((e) => e.rowIndex));
      for (const e of attRoster) if (!namedRows.has(e.rowIndex)) presence.set(e.rowIndex, 'P');
    }
  }

  const absentNow = attRoster.filter((e) => presence.get(e.rowIndex) === 'A').length + pendingAbsent;
  const presentNow = rosterSize - absentNow;

  if (att && attSheet && statusCol) {
    const vocab = statusVocabulary(attSheet, statusCol);
    for (const e of attRoster) {
      const next = presence.get(e.rowIndex);
      if (!next || next === '?' || next === before.get(e.rowIndex)) continue;
      const label = rowLabel(e);
      const changed = stage(attSheet, e.rowIndex, label, statusCol, vocab[next], { note: rowNotes.get(e.rowIndex) });
      if (changed && att.cols.updated) stage(attSheet, e.rowIndex, label, att.cols.updated, stamp, { derived: true });
    }
  }

  // ── 2. Guardrail: head-count maths ───────────────────────────────────────
  if (isAdmin && rosterSize > 0) {
    if (intent.presentCount !== null && intent.presentCount !== presentNow) {
      warn({
        id: 'math',
        kind: 'math',
        tone: 'amber',
        title: 'Head-count does not add up',
        message: `You said ${intent.presentCount} present, but the roster has ${rosterSize} students and ${absentNow} ${absentNow === 1 ? 'is' : 'are'} absent, so ${presentNow} should be present.`,
        blocking: false,
        fixes: [{ label: `Auto-fix: use ${presentNow} present`, fix: { type: 'setPresentCount', value: presentNow } }],
      });
    }
    if (intent.absentCount !== null && intent.absentCount !== absentNow) {
      warn({
        id: 'math-absent',
        kind: 'math',
        tone: 'amber',
        title: 'Absent count does not match the register',
        message: `You said ${intent.absentCount} absent, but ${absentNow} ${absentNow === 1 ? 'student is' : 'students are'} marked absent. Name the absent students to update the Attendance tab.`,
        blocking: false,
        fixes: [],
      });
    }
  }

  // ── 3. Mid-Day Meal log ──────────────────────────────────────────────────
  if (isAdmin && (intent.presentCount !== null || intent.mdmCount !== null)) {
    const mdm = schema.mdm;
    const sheet = sheetByName(mdm?.name);
    if (!mdm || !sheet || !mdm.cols.mdm) {
      missingTab('no-mdm', 'Mid-Day Meal');
    } else {
      const { date, classCol, present, status } = mdm.cols;
      const totalPresent = intent.presentCount ?? (rosterSize > 0 ? presentNow : null);
      let rowIndex = date
        ? sheet.rows.findIndex(
            (r) =>
              normalizeDateCell(r[date] ?? null) === today &&
              (!classCol || !cls || normClass(r[classCol]) === normClass(cls)),
          )
        : -1;
      if (rowIndex < 0) rowIndex = sheet.rows.length;
      const isNew = rowIndex >= sheet.rows.length;
      const label = `${today}${cls ? ` · ${cls}` : ''}`;
      if (isNew) {
        if (date) stage(sheet, rowIndex, label, date, today, { derived: true });
        if (classCol && cls) stage(sheet, rowIndex, label, classCol, cls, { derived: true });
      }
      if (present && totalPresent !== null) {
        const computed = intent.presentCount === null;
        stage(sheet, rowIndex, label, present, totalPresent, {
          derived: computed,
          note: computed ? 'Computed from the Attendance tab' : undefined,
        });
      }
      if (intent.mdmCount !== null) stage(sheet, rowIndex, label, mdm.cols.mdm, intent.mdmCount);
      if (status) {
        if (intent.mdmCount !== null) stage(sheet, rowIndex, label, status, 'Logged', { derived: true });
        else if (isNew) stage(sheet, rowIndex, label, status, 'Pending', { derived: true });
      }
      if (intent.mdmCount !== null && totalPresent !== null && intent.mdmCount > totalPresent) {
        warn({
          id: 'mdm',
          kind: 'mdm',
          tone: 'amber',
          title: 'More meals than students',
          message: `MDM count ${intent.mdmCount} is higher than the ${totalPresent} student${totalPresent === 1 ? '' : 's'} present today.`,
          blocking: false,
          fixes: [{ label: `Auto-fix: set MDM to ${totalPresent}`, fix: { type: 'setMdmCount', value: totalPresent } }],
        });
      }
    }
  }

  // ── 4. Marks ─────────────────────────────────────────────────────────────
  const marksByStudent = new Map<string, { label: string; score: number; max: number | null }>();
  if (intent.marks) {
    const ms = schema.marks;
    const sheet = sheetByName(ms?.name);
    if (!ms || !sheet) {
      missingTab('no-marks', 'marks');
    } else {
      const column = findSubjectColumn(ms.subjectColumns, intent.marks.subject, intent.marks.test);
      if (!column) {
        const asked = [intent.marks.subject, intent.marks.test].filter(Boolean).join(' ');
        warn({
          id: 'subject',
          kind: 'schema',
          tone: 'red',
          title: asked ? `No “${asked}” column in ${ms.name}` : 'Which subject are these marks for?',
          message: `Available mark columns: ${ms.subjectColumns.join(', ') || 'none'}. Say the subject and test, for example “Unit Test 2 Maths marks: Ravi Kumar 18”.`,
          blocking: false,
          fixes: [],
        });
      } else {
        const roster = buildRoster(sheet, ms);
        const columnLabel = column.replace(/_/g, ' ');
        intent.marks.entries.forEach((entry, entryIndex) => {
          const r = resolve(entry.name, roster, `${ms.name} → ${column}`);
          if (r.status !== 'resolved') return;
          const row = sheet.rows[r.entry.rowIndex];
          const max = ms.cols.max ? toNumber(row[ms.cols.max]) : null;
          const label = rowLabel(r.entry);
          if (entry.value === 'AB') {
            stage(sheet, r.entry.rowIndex, label, column, 'AB', { note: r.note ?? 'Absent for this test' });
            return;
          }
          const tooHigh = max !== null && entry.value > max;
          if (tooHigh || entry.value < 0) {
            const changed = stage(sheet, r.entry.rowIndex, label, column, entry.value, { note: r.note, flag: 'range' });
            if (!changed) return;
            const fixes: { label: string; fix: PlanFix }[] = [];
            if (tooHigh && max !== null) {
              fixes.push({ label: `Use ${max} (max)`, fix: { type: 'setMark', entryIndex, value: max } });
            }
            fixes.push({ label: 'Skip this mark', fix: { type: 'dropMark', entryIndex } });
            warn({
              id: `range|${entryIndex}`,
              kind: 'range',
              tone: 'amber',
              title: tooHigh
                ? `${r.entry.name}: ${entry.value} is more than the maximum ${max}`
                : `${r.entry.name}: ${entry.value} is below zero`,
              message: `${columnLabel} is marked out of ${max ?? '?'}. This mark will not be saved until you correct or skip it.`,
              blocking: true,
              fixes,
              customMark: max !== null ? { entryIndex, max } : undefined,
            });
            return;
          }
          const changed = stage(sheet, r.entry.rowIndex, label, column, entry.value, { note: r.note });
          if (!changed) {
            info(`same|${entryIndex}`, `${r.entry.name} already has ${entry.value}`, `No change needed in ${column}.`);
          }
          marksByStudent.set(normName(r.entry.name), { label: columnLabel, score: entry.value, max });
        });
      }
    }
  }

  // ── 5. Teacher's daily diary ─────────────────────────────────────────────
  if (intent.diary) {
    const ds = schema.diary;
    const sheet = sheetByName(ds?.name);
    if (!ds || !sheet) {
      missingTab('no-diary', 'daily diary');
    } else {
      const d = intent.diary;
      const { date, period, classCol, topic, present, notes } = ds.cols;
      let rowIndex =
        d.period !== null && period && date
          ? sheet.rows.findIndex(
              (r) =>
                normalizeDateCell(r[date] ?? null) === today &&
                toNumber(r[period]) === d.period &&
                (!classCol || !cls || normClass(r[classCol]) === normClass(cls)),
            )
          : -1;
      if (rowIndex < 0) rowIndex = sheet.rows.length;
      const isNew = rowIndex >= sheet.rows.length;
      const label = `${today}${d.period !== null ? ` · Period ${d.period}` : ''}`;
      if (isNew) {
        if (date) stage(sheet, rowIndex, label, date, today, { derived: true });
        if (period && d.period !== null) stage(sheet, rowIndex, label, period, d.period);
        if (classCol && cls) stage(sheet, rowIndex, label, classCol, cls, { derived: true });
      }
      if (topic && d.topic) stage(sheet, rowIndex, label, topic, d.topic);
      const diaryPresent = d.presentCount ?? (rosterSize > 0 ? presentNow : null);
      if (present && diaryPresent !== null) {
        const computed = d.presentCount === null;
        stage(sheet, rowIndex, label, present, diaryPresent, {
          derived: computed,
          note: computed ? 'Computed from the Attendance tab' : undefined,
        });
      }
      if (notes && d.notes) stage(sheet, rowIndex, label, notes, d.notes);
      if (d.presentCount !== null && rosterSize > 0 && d.presentCount !== presentNow) {
        warn({
          id: 'math-diary',
          kind: 'math',
          tone: 'amber',
          title: 'Diary head-count differs from Attendance',
          message: `You said ${d.presentCount} present, but the Attendance tab shows ${presentNow} of ${rosterSize} present (${absentNow} absent).`,
          blocking: false,
          fixes: [{ label: `Auto-fix: use ${presentNow} present`, fix: { type: 'setDiaryPresent', value: presentNow } }],
        });
      }
    }
  }

  // ── 6. Parent SMS drafts ─────────────────────────────────────────────────
  const smsDrafts: SmsDraft[] = [];
  if (intent.smsTargets.length > 0 || intent.smsAllAbsent) {
    if (!att || !attSheet) {
      missingTab('no-sms-roster', 'attendance');
    } else {
      const targets: RosterEntry[] = [];
      const add = (e: RosterEntry): void => {
        if (!targets.some((t) => t.key === e.key)) targets.push(e);
      };
      for (const spoken of intent.smsTargets) {
        const r = resolve(spoken, attRoster, 'Parent SMS');
        if (r.status === 'resolved') add(r.entry);
      }
      if (intent.smsAllAbsent) {
        const pool = namedAbsent.length > 0 ? namedAbsent : attRoster.filter((e) => presence.get(e.rowIndex) === 'A');
        pool.forEach(add);
        if (pool.length === 0 && pendingAbsent === 0) {
          info('sms-none', 'No absent students to message', 'Nobody is marked absent, so no parent SMS was drafted.');
        }
      }
      for (const e of targets) {
        const key = `sms|${e.key}`;
        const edit = smsEdits[key] ?? {};
        if (edit.removed) continue;
        const phone = att.cols.phone ? String(attSheet.rows[e.rowIndex][att.cols.phone] ?? '').trim() : '';
        if (!phone) {
          warn({
            id: `phone|${e.key}`,
            kind: 'schema',
            tone: 'amber',
            title: `No parent phone number for ${e.name}`,
            message: 'Add the number in the register to message this parent. No SMS was drafted.',
            blocking: false,
            fixes: [],
          });
          continue;
        }
        const lang = edit.lang ?? (opts.smsLang === 'auto' ? intent.language : opts.smsLang);
        const marks = marksByStudent.get(normName(e.name));
        const kind: SmsDraft['kind'] = presence.get(e.rowIndex) === 'A' ? 'absence' : marks ? 'marks' : 'general';
        const text =
          edit.text ??
          composeSms({
            lang,
            kind,
            studentName: e.name,
            roll: e.roll,
            classLabel: cls,
            date: toDisplayDate(opts.now),
            marks,
          });
        smsDrafts.push({ key, studentName: e.name, roll: e.roll, phone, lang, text, kind });
      }
    }
  }

  // ── 7. Cross-checks that apply to every command ──────────────────────────
  if (intent.classLabel && cls && normClass(intent.classLabel) !== normClass(cls)) {
    warn({
      id: 'class',
      kind: 'class',
      tone: 'amber',
      title: `You said Class ${intent.classLabel}, but this workbook is Class ${cls}`,
      message: 'The changes below would be written to the open workbook. Discard if you opened the wrong register.',
      blocking: false,
      fixes: [],
    });
  }
  if (intent.unparsed.length > 0) {
    info('unparsed', 'Some words were ignored', `Not understood: “${intent.unparsed.join(', ')}”.`);
  }

  const sheetOrder = new Map(workbook.sheets.map((s, i) => [s.name, i] as const));
  const columnOrder = (m: Mutation): number => sheetByName(m.sheet)?.columns.indexOf(m.column) ?? 0;
  const list = [...mutations.values()].sort(
    (a, b) =>
      (sheetOrder.get(a.sheet) ?? 0) - (sheetOrder.get(b.sheet) ?? 0) ||
      a.rowIndex - b.rowIndex ||
      columnOrder(a) - columnOrder(b),
  );

  const tabs = [...new Set(list.map((m) => m.sheet))];
  const routedTabs = smsDrafts.length > 0 ? [...tabs, SMS_TAB] : tabs;
  const blockers = ambiguities.length + warnings.filter((w) => w.blocking).length;

  const cellText = `${list.length} cell${list.length === 1 ? '' : 's'}`;
  const headline =
    list.length > 0
      ? `${cellText} in ${tabs.join(', ')}${smsDrafts.length > 0 ? ` + ${smsDrafts.length} SMS` : ''}`
      : smsDrafts.length > 0
        ? `${smsDrafts.length} parent SMS`
        : 'No changes';

  return {
    mutations: list,
    ambiguities,
    warnings,
    smsDrafts,
    routedTabs,
    blockers,
    headline,
    spokenSummary: speakable(list.length, tabs, smsDrafts.length, ambiguities, warnings),
  };
}

function speakable(
  cells: number,
  tabs: string[],
  sms: number,
  ambiguities: Ambiguity[],
  warnings: PlanWarning[],
): string {
  if (ambiguities.length > 0) {
    const a = ambiguities[0];
    const names = a.candidates.map((c) => c.label.replace(/\s*\(.*\)$/, '')).join(' or ');
    return a.reason === 'multiple'
      ? `Which ${a.spoken}? ${names}? Please choose.`
      : `I could not find ${a.spoken}. Did you mean ${names}?`;
  }
  const blocking = warnings.find((w) => w.blocking);
  if (blocking) return `${blocking.title}. Please fix it before saving.`;
  if (cells === 0 && sms === 0) return 'Nothing to update.';
  const parts: string[] = [];
  if (cells > 0) {
    parts.push(`${cells} change${cells === 1 ? '' : 's'} ready in ${tabs.map((t) => t.replace(/_/g, ' ')).join(' and ')}.`);
  }
  if (sms > 0) parts.push(`${sms} parent S M S drafted.`);
  const amber = warnings.filter((w) => w.tone === 'amber').length;
  if (amber > 0) parts.push(`${amber} warning${amber === 1 ? '' : 's'} to check.`);
  parts.push('Say confirm to update the sheet.');
  return parts.join(' ');
}

/** Applies a teacher decision (resolution chip, auto-fix, corrected mark) to the staged command. */
export function applyFix(staged: StagedState, fix: PlanFix): StagedState {
  const { intent } = staged;
  switch (fix.type) {
    case 'setPresentCount':
      return { ...staged, intent: { ...intent, presentCount: fix.value } };
    case 'setMdmCount':
      return { ...staged, intent: { ...intent, mdmCount: fix.value } };
    case 'setDiaryPresent':
      return intent.diary
        ? { ...staged, intent: { ...intent, diary: { ...intent.diary, presentCount: fix.value } } }
        : staged;
    case 'setMark':
      return intent.marks
        ? {
            ...staged,
            intent: {
              ...intent,
              marks: {
                ...intent.marks,
                entries: intent.marks.entries.map((e, i) => (i === fix.entryIndex ? { ...e, value: fix.value } : e)),
              },
            },
          }
        : staged;
    case 'dropMark':
      return intent.marks
        ? {
            ...staged,
            intent: {
              ...intent,
              marks: { ...intent.marks, entries: intent.marks.entries.filter((_, i) => i !== fix.entryIndex) },
            },
          }
        : staged;
    case 'resolveName':
      return { ...staged, resolutions: { ...staged.resolutions, [fix.key]: fix.choice } };
  }
}
