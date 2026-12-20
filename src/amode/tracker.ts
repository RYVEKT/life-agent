import type { Block, Kind, Minute, Response } from '../engine/types.ts';
import { LATER_MIN } from '../engine/plan.ts';

/** 提案として数える行動。freeと固定ブロック（予定・移動・就寝準備・睡眠）は提案に含めない。 */
export const PROPOSAL_KINDS: readonly Kind[] = ['breakfast', 'lunch', 'dinner', 'nap', 'walk', 'move', 'focus'];

export type ProposalStatus = 'pending' | 'done' | 'never' | 'superseded';

export interface Proposal {
  id: string;
  kind: Kind;
  title: string;
  taskId?: string;
  firstShownAt: Minute;
  lastShownAt: Minute;
  status: ProposalStatus;
  /** 「後で」を押したとき、休みが終わる時刻。この時刻までは別の行動が「今」になっても締めない。 */
  laterUntil?: Minute;
}

export function isProposal(block: { kind: Kind }): boolean {
  return PROPOSAL_KINDS.includes(block.kind);
}

function sameProposal(a: { kind: Kind; taskId?: string }, b: { kind: Kind; taskId?: string }): boolean {
  return a.kind === b.kind && (a.taskId ?? null) === (b.taskId ?? null);
}

/** 「後で」の休み中で、まだ締めない提案か。 */
function resting(p: Proposal, at: Minute): boolean {
  return p.status === 'pending' && p.laterUntil !== undefined && at < p.laterUntil;
}

/**
 * 「今」の行動を見て提案を記録する。
 * - 提案が「今」のままなら同じ1件として表示時刻だけ更新する。
 * - 別の提案が「今」になったら、未反応の前の提案を未実行（superseded）で締める。
 * - 固定の予定・移動などが「今」になったときも、未反応の提案は締める。
 * - freeは提案ではないので、未反応の提案は締めずに残す。
 * - 「後で」を押した提案は、休み（45分）の間は何が「今」になっても締めない。
 *   休み明けに同じ提案が「今」に戻れば同じ1件として追い、戻らずに別の行動が「今」になったら締める。
 */
export function trackNow(proposals: Proposal[], nowBlock: Block, at: Minute): Proposal[] {
  const out = proposals.map((p) => ({ ...p }));
  const closeOthers = (keep?: Proposal) => {
    for (const p of out) {
      if (p !== keep && p.status === 'pending' && !resting(p, at)) p.status = 'superseded';
    }
  };
  if (isProposal(nowBlock)) {
    const same = out.find((p) => p.status === 'pending' && sameProposal(p, nowBlock));
    if (same) {
      same.lastShownAt = at;
      closeOthers(same);
      return out;
    }
    closeOthers();
    out.push({
      id: `p${out.length + 1}`,
      kind: nowBlock.kind,
      title: nowBlock.title,
      ...(nowBlock.taskId ? { taskId: nowBlock.taskId } : {}),
      firstShownAt: at,
      lastShownAt: at,
      status: 'pending',
    });
    return out;
  }
  if (nowBlock.kind !== 'free') closeOthers();
  return out;
}

/**
 * ユーザーの反応を記録する。「後で」は同じ提案のまま残し、at から45分は締めないようにする。
 */
export function resolveProposal(proposals: Proposal[], block: Block, response: Response, at: Minute): Proposal[] {
  const out = proposals.map((p) => ({ ...p }));
  const pending = out.find((p) => p.status === 'pending' && sameProposal(p, block));
  if (!pending) return out;
  if (response === 'later') {
    pending.laterUntil = at + LATER_MIN;
    return out;
  }
  pending.status = response === 'done' ? 'done' : 'never';
  return out;
}

export interface DayStats {
  proposals: number;
  done: number;
  never: number;
  superseded: number;
  pending: number;
  rate: number | null;
}

/** 実行率は「実行数 ÷ 提示数」。未反応（pending）と差し替え（superseded）は未実行として分母に入る。 */
export function dayStats(proposals: Proposal[]): DayStats {
  const count = (status: ProposalStatus) => proposals.filter((p) => p.status === status).length;
  const done = count('done');
  const total = proposals.length;
  return {
    proposals: total,
    done,
    never: count('never'),
    superseded: count('superseded'),
    pending: count('pending'),
    rate: total === 0 ? null : done / total,
  };
}

export interface ProgramDayInput {
  date: string;
  proposals: Proposal[];
  satisfied: boolean | null;
  nightlyRecorded: boolean;
  morningRecorded: boolean;
  memo?: string;
}

export interface ProgramDay extends ProgramDayInput {
  stats: DayStats;
}

export interface PeriodSummary {
  days: ProgramDay[];
  proposals: number;
  done: number;
  rate: number | null;
  satisfiedDays: number;
  nightlyRecordedDays: number;
  morningRecordedDays: number;
}

export interface ProgramSummary extends PeriodSummary {
  passed: boolean;
}

export const PROGRAM_DAYS = 14;
export const INTERIM_DAYS = 7;
export const PASS_RATE = 0.3;
export const PASS_SATISFIED_DAYS = 10;

/** YYYY-MM-DD に n日を足す（タイムゾーンの影響を受けないようUTCで計算）。 */
export function addDays(date: string, n: number): string {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

export function dateRange(start: string, count: number): string[] {
  return Array.from({ length: count }, (_, i) => addDays(start, i));
}

/** 1日の区切り（当日0時からの分）。これより前の時刻は前日として扱う。 */
export const DAY_START_MIN = 240;

/**
 * 暦の日付と時刻（0時からの分）から、Aモードで記録する日とその日の「今」を求める。
 * 4時より前は前日の続きとし、時刻は前日0時からの分（1440以上）で返す。
 * 夜の記録を0時過ぎに保存しても前日分になり、0時〜4時の画面は前日の計画の続きになる。
 */
export function programDay(calendarDate: string, clockMin: Minute): { date: string; now: Minute } {
  if (clockMin < DAY_START_MIN) return { date: addDays(calendarDate, -1), now: clockMin + 1440 };
  return { date: calendarDate, now: clockMin };
}

function periodSummary(start: string, inputs: ProgramDayInput[], count: number): PeriodSummary {
  const byDate = new Map(inputs.map((x) => [x.date, x]));
  const days: ProgramDay[] = dateRange(start, count).map((date) => {
    const x = byDate.get(date);
    const base: ProgramDayInput = x ?? {
      date, proposals: [], satisfied: null, nightlyRecorded: false, morningRecorded: false,
    };
    return { ...base, stats: dayStats(base.proposals) };
  });
  const proposals = days.reduce((n, d) => n + d.stats.proposals, 0);
  const done = days.reduce((n, d) => n + d.stats.done, 0);
  const rate = proposals === 0 ? null : done / proposals;
  const satisfiedDays = days.filter((d) => d.satisfied === true).length;
  const nightlyRecordedDays = days.filter((d) => d.nightlyRecorded).length;
  const morningRecordedDays = days.filter((d) => d.morningRecorded).length;
  return { days, proposals, done, rate, satisfiedDays, nightlyRecordedDays, morningRecordedDays };
}

/**
 * 14日間の集計。合格ラインは次の3つすべて:
 * 実行率30%以上、納得が10日以上、夜の記録が14日分そろっていること。
 */
export function summarizeProgram(start: string, inputs: ProgramDayInput[]): ProgramSummary {
  const s = periodSummary(start, inputs, PROGRAM_DAYS);
  const passed = s.rate !== null && s.rate >= PASS_RATE
    && s.satisfiedDays >= PASS_SATISFIED_DAYS
    && s.nightlyRecordedDays >= PROGRAM_DAYS;
  return { ...s, passed };
}

/** 7日目の中間集計。判定はせず、記録だけを見る。 */
export function summarizeInterim(start: string, inputs: ProgramDayInput[]): PeriodSummary {
  return periodSummary(start, inputs, INTERIM_DAYS);
}
