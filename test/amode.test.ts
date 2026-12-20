import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Block, Context, Kind } from '../src/engine/types.ts';
import { makePlan, respond } from '../src/engine/plan.ts';
import { sampleDay } from '../src/sim/sample.ts';
import {
  addDays, dateRange, dayStats, programDay, resolveProposal, summarizeInterim, summarizeProgram, trackNow,
} from '../src/amode/tracker.ts';
import type { ProgramDayInput, Proposal } from '../src/amode/tracker.ts';

const block = (kind: Kind, o: Partial<Block> = {}): Block => ({
  kind, title: kind, start: 600, end: 620, score: 0.6, reasons: [], ...o,
});

test('同じ提案は「今」のまま何度見ても1件にまとめる', () => {
  let p: Proposal[] = [];
  p = trackNow(p, block('walk'), 600);
  p = trackNow(p, block('walk'), 605);
  p = trackNow(p, { ...block('walk'), start: 610, end: 630 }, 610);
  assert.equal(p.length, 1);
  assert.equal(p[0].status, 'pending');
  assert.equal(p[0].firstShownAt, 600);
  assert.equal(p[0].lastShownAt, 610);
});

test('無関係なfreeを挟んでも、未反応の提案は残る', () => {
  let p: Proposal[] = [];
  p = trackNow(p, block('nap'), 780);
  p = resolveProposal(p, block('nap'), 'later', 780);
  p = trackNow(p, block('free'), 785);
  assert.equal(p.length, 1);
  assert.equal(p[0].status, 'pending');
  // 45分後に同じ提案が戻ったら同じ1件
  p = trackNow(p, block('nap'), 825);
  assert.equal(p.length, 1);
  assert.equal(p[0].status, 'pending');
});

test('未反応のまま別の提案が「今」になったら前の提案は未実行で締め、新しい提案を立てる', () => {
  let p: Proposal[] = [];
  p = trackNow(p, block('nap'), 780);
  p = trackNow(p, block('move'), 785);
  assert.equal(p.length, 2);
  assert.equal(p[0].status, 'superseded');
  assert.equal(p[1].kind, 'move');
  assert.equal(p[1].status, 'pending');
});

test('「後で」の休み中は、別の提案や固定の予定が「今」になっても締めず、戻ったら同じ1件', () => {
  let p: Proposal[] = [];
  p = trackNow(p, block('nap'), 780);
  p = resolveProposal(p, block('nap'), 'later', 780);
  assert.equal(p[0].laterUntil, 825);
  p = trackNow(p, block('lunch'), 781);
  p = trackNow(p, block('event', { title: '打ち合わせ' }), 800);
  assert.equal(p.length, 2);
  assert.equal(p[0].status, 'pending');
  assert.equal(p[1].status, 'superseded');
  p = trackNow(p, block('nap'), 825);
  assert.equal(p.length, 2);
  assert.equal(p[0].status, 'pending');
  assert.equal(p[0].lastShownAt, 825);
  p = resolveProposal(p, block('nap'), 'done', 830);
  assert.deepEqual(dayStats(p).proposals, 2);
  assert.equal(dayStats(p).done, 1);
});

test('「後で」の休みが明けても戻らず、別の行動が「今」になったら未実行で締める', () => {
  let p: Proposal[] = [];
  p = trackNow(p, block('nap'), 805);
  p = resolveProposal(p, block('nap'), 'later', 805);
  p = trackNow(p, block('walk'), 810);
  assert.equal(p[0].status, 'pending');
  p = trackNow(p, block('walk'), 849);
  assert.equal(p[0].status, 'pending');
  // 休みは850で明ける。歩くは同じ件のまま続き、仮眠は締める。
  p = trackNow(p, block('walk'), 850);
  assert.equal(p[0].status, 'superseded');
  assert.equal(p[1].status, 'pending');
  assert.equal(p.length, 2);
});

test('「後で」をもう一度押すと休みを延ばす', () => {
  let p: Proposal[] = trackNow([], block('nap'), 780);
  p = resolveProposal(p, block('nap'), 'later', 780);
  p = trackNow(p, block('nap'), 825);
  p = resolveProposal(p, block('nap'), 'later', 826);
  assert.equal(p[0].laterUntil, 871);
  p = trackNow(p, block('walk'), 830);
  assert.equal(p[0].status, 'pending');
});

test('エンジンと合わせて: 昼の仮眠で「後で」を押し、45分後に戻った仮眠は同じ1件として数える', () => {
  const ctxAt = (base: Context, now: number): Context => ({ ...base, now, lastActiveAt: now - 30 });
  let ctx = ctxAt(sampleDay(), 780);
  let plan = makePlan(ctx);
  assert.equal(plan.now.kind, 'nap');
  let p = trackNow([], plan.now, 780);
  ctx = respond(ctx, plan.now, 'later');
  p = resolveProposal(p, plan.now, 'later', 780);
  const kindsSeen: Kind[] = [];
  for (let t = 780; t <= 825; t += 5) {
    plan = makePlan(ctxAt(ctx, t));
    kindsSeen.push(plan.now.kind);
    p = trackNow(p, plan.now, t);
  }
  // 休み中は別の提案（昼食）が「今」になり、825分に仮眠が戻る
  assert.ok(kindsSeen.includes('lunch'));
  assert.equal(kindsSeen.at(-1), 'nap');
  const naps = p.filter((x) => x.kind === 'nap');
  assert.equal(naps.length, 1);
  assert.equal(naps[0].status, 'pending');
  assert.equal(naps[0].firstShownAt, 780);
  assert.equal(naps[0].lastShownAt, 825);
});

test('固定の予定や別タスクの集中に変わったら未反応の提案を締める', () => {
  let p: Proposal[] = [];
  p = trackNow(p, block('focus', { taskId: 't1', title: '提案書を進める' }), 615);
  p = trackNow(p, block('event', { title: '朝会' }), 630);
  assert.equal(p[0].status, 'superseded');

  p = trackNow(p, block('focus', { taskId: 't1' }), 640);
  p = trackNow(p, block('focus', { taskId: 't2' }), 650);
  assert.equal(p[1].status, 'superseded');
  assert.equal(p[2].taskId, 't2');
  assert.equal(p[2].status, 'pending');
});

test('「やった」の後に再提示された同じ種類は別の提案として数える', () => {
  let p: Proposal[] = [];
  p = trackNow(p, block('move'), 600);
  p = resolveProposal(p, block('move'), 'done', 605);
  p = trackNow(p, block('move'), 680);
  assert.equal(p.length, 2);
  assert.equal(p[0].status, 'done');
  assert.equal(p[1].status, 'pending');
});

test('反応の反映: やった=done、いらない=never、「後で」はpendingのまま', () => {
  let p: Proposal[] = trackNow([], block('walk'), 600);
  p = resolveProposal(p, block('walk'), 'later', 600);
  assert.equal(p[0].status, 'pending');
  p = resolveProposal(p, block('walk'), 'never', 610);
  assert.equal(p[0].status, 'never');
  assert.equal(resolveProposal([], block('walk'), 'done', 600).length, 0);
});

test('実行率は実行数÷提示数。未反応・差し替え・不要は未実行として分母に入る', () => {
  const p: Proposal[] = [
    { id: 'p1', kind: 'walk', title: '', firstShownAt: 600, lastShownAt: 600, status: 'done' },
    { id: 'p2', kind: 'nap', title: '', firstShownAt: 700, lastShownAt: 700, status: 'never' },
    { id: 'p3', kind: 'move', title: '', firstShownAt: 800, lastShownAt: 800, status: 'superseded' },
    { id: 'p4', kind: 'focus', title: '', firstShownAt: 900, lastShownAt: 900, status: 'pending' },
  ];
  const s = dayStats(p);
  assert.deepEqual([s.proposals, s.done, s.never, s.superseded, s.pending], [4, 1, 1, 1, 1]);
  assert.equal(s.rate, 0.25);
  assert.equal(dayStats([]).rate, null);
});

test('日付計算は月・年をまたいでもずれない', () => {
  assert.equal(addDays('2027-01-04', 13), '2027-01-17');
  assert.equal(addDays('2026-12-25', 14), '2027-01-08');
  assert.equal(addDays('2028-02-28', 1), '2028-02-29');
  assert.equal(dateRange('2027-01-04', 3).join(','), '2027-01-04,2027-01-05,2027-01-06');
});

const doneProposal = (id: string): Proposal => ({
  id, kind: 'walk', title: '', firstShownAt: 600, lastShownAt: 600, status: 'done',
});
const pendingProposal = (id: string): Proposal => ({
  id, kind: 'walk', title: '', firstShownAt: 600, lastShownAt: 600, status: 'pending',
});

function fullDays(overrides: (i: number) => Partial<ProgramDayInput> = () => ({})): ProgramDayInput[] {
  return dateRange('2027-01-04', 14).map((date, i) => ({
    date,
    proposals: [doneProposal('p1')],
    satisfied: true,
    nightlyRecorded: true,
    morningRecorded: true,
    ...overrides(i),
  }));
}

test('14日間の集計: 実行率30%以上・納得10日以上・夜の記録14日で合格', () => {
  const s = summarizeProgram('2027-01-04', fullDays());
  assert.equal(s.days.length, 14);
  assert.equal(s.proposals, 14);
  assert.equal(s.done, 14);
  assert.equal(s.rate, 1);
  assert.equal(s.satisfiedDays, 14);
  assert.equal(s.nightlyRecordedDays, 14);
  assert.equal(s.passed, true);
});

test('合格ライン: 実行率が3割未満、納得が9日、夜の記録が13日ならいずれも不合格', () => {
  const lowRate = fullDays(() => ({
    proposals: [doneProposal('p1'), pendingProposal('p2'), pendingProposal('p3'), pendingProposal('p4')],
  }));
  const sLow = summarizeProgram('2027-01-04', lowRate);
  assert.ok(sLow.rate !== null && sLow.rate < 0.3);
  assert.equal(sLow.passed, false);
  const lowSat = fullDays((i) => (i < 5 ? { satisfied: false } : {}));
  assert.equal(summarizeProgram('2027-01-04', lowSat).satisfiedDays, 9);
  assert.equal(summarizeProgram('2027-01-04', lowSat).passed, false);
  const missNight = fullDays((i) => (i === 13 ? { nightlyRecorded: false, satisfied: null } : {}));
  assert.equal(summarizeProgram('2027-01-04', missNight).passed, false);
  // ちょうど3割（各日10件中3件実行）は合格
  const exact = fullDays(() => ({
    proposals: [doneProposal('p1'), doneProposal('p2'), doneProposal('p3'), ...Array.from({ length: 7 }, (_, k) => pendingProposal(`q${k}`))],
  }));
  const sExact = summarizeProgram('2027-01-04', exact);
  assert.equal(sExact.rate, 0.3);
  assert.equal(sExact.passed, true);
});

test('中間集計は1〜7日目だけを数え、8日目以降を含めない', () => {
  const inputs: ProgramDayInput[] = [
    ...fullDays().slice(0, 7),
    { date: '2027-01-11', proposals: [doneProposal('later')], satisfied: false, nightlyRecorded: false, morningRecorded: true },
  ];
  const s = summarizeInterim('2027-01-04', inputs);
  assert.equal(s.days.length, 7);
  assert.equal(s.proposals, 7);
  assert.equal(s.done, 7);
  assert.equal(s.satisfiedDays, 7);
  assert.equal(s.nightlyRecordedDays, 7);
  assert.equal(s.days[6].date, '2027-01-10');
});

test('集計は14日間の窓の外の日を無視し、未入力の日は欠損として数える', () => {
  const inputs: ProgramDayInput[] = [
    { date: '2027-01-03', proposals: [doneProposal('x')], satisfied: true, nightlyRecorded: true, morningRecorded: true },
    ...fullDays().slice(0, 5),
  ];
  const s = summarizeProgram('2027-01-04', inputs);
  assert.equal(s.proposals, 5);
  assert.equal(s.nightlyRecordedDays, 5);
  assert.equal(s.days[0].date, '2027-01-04');
  assert.equal(s.days[13].morningRecorded, false);
  assert.equal(s.days[13].stats.rate, null);
  assert.equal(s.passed, false);
});

test('1日の区切りは朝4時: 0時〜4時は前日の続きとして、前日0時からの分で扱う', () => {
  assert.deepEqual(programDay('2027-01-05', 30), { date: '2027-01-04', now: 1470 });
  assert.deepEqual(programDay('2027-01-05', 239), { date: '2027-01-04', now: 1679 });
  assert.deepEqual(programDay('2027-01-05', 240), { date: '2027-01-05', now: 240 });
  assert.deepEqual(programDay('2027-01-04', 1439), { date: '2027-01-04', now: 1439 });
  // 月・年をまたぐ
  assert.deepEqual(programDay('2027-01-01', 60), { date: '2026-12-31', now: 1500 });
  assert.deepEqual(programDay('2027-03-01', 0), { date: '2027-02-28', now: 1440 });
});

test('0時過ぎに保存した最終日の夜の記録も14日分に入る', () => {
  // 14日目（01-17）の夜の記録を 01-18 の0:20に保存した場合
  const { date } = programDay('2027-01-18', 20);
  assert.equal(date, '2027-01-17');
  const inputs = fullDays().map((d) => (d.date === date ? { ...d, nightlyRecorded: true } : d));
  const s = summarizeProgram('2027-01-04', inputs);
  assert.equal(s.nightlyRecordedDays, 14);
  assert.equal(s.passed, true);
});

test('0時過ぎの「今」は前日の計画の続きで、眠る時間なら散歩や集中を出さない', () => {
  const { now } = programDay('2027-01-05', 30);
  const plan = makePlan({ ...sampleDay(), now, lastActiveAt: now - 30 });
  assert.equal(plan.now.kind, 'sleep');
  assert.equal(plan.now.start, now);
  assert.ok(plan.blocks.every((b) => b.kind !== 'walk' && b.kind !== 'focus'));
});
