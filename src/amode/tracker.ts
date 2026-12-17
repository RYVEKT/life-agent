import type { Block, Kind, Minute, Response } from '../engine/types.ts';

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
}

export function isProposal(block: { kind: Kind }): boolean {
  return PROPOSAL_KINDS.includes(block.kind);
}

function sameProposal(a: { kind: Kind; taskId?: string }, b: { kind: Kind; taskId?: string }): boolean {
  return a.kind === b.kind && (a.taskId ?? null) === (b.taskId ?? null);
}

/**
 * 「今」の行動を見て提案を記録する。
 * - 提案が「今」のままなら同じ1件として表示時刻だけ更新する。
 * - 別の提案が「今」になったら、未反応の前の提案を未実行（superseded）で締める。
 * - 固定の予定・移動などが「今」になったときも、未反応の提案は締める。
 * - freeは提案ではないので、未反応の提案は締めずに残す（「後で」の休み中にfreeを挟む場合がある）。
 */
export function trackNow(proposals: Proposal[], nowBlock: Block, at: Minute): Proposal[] {
  const out = proposals.map((p) => ({ ...p }));
  const pending = out.find((p) => p.status === 'pending');
  if (isProposal(nowBlock)) {
    if (pending && sameProposal(pending, nowBlock)) {
      pending.lastShownAt = at;
      return out;
    }
    if (pending) pending.status = 'superseded';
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
  if (nowBlock.kind !== 'free' && pending) pending.status = 'superseded';
  return out;
}

/** ユーザーの反応を記録する。「後で」は同じ提案のまま残す。 */
export function resolveProposal(proposals: Proposal[], block: Block, response: Response): Proposal[] {
  const out = proposals.map((p) => ({ ...p }));
  const pending = out.find((p) => p.status === 'pending' && sameProposal(p, block));
  if (!pending || response === 'later') return out;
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
