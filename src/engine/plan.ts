import type { Block, CalendarEvent, Context, Minute, Plan, Push, Response } from './types.ts';
import { candidates } from './candidates.ts';
import { DAY, bedtime, duration, hhmm, sleepDebt, weatherAt } from './state.ts';

const PRIORITY: Partial<Record<Block['kind'], number>> = { event: 3, travel: 2, sleep: 1, winddown: 1 };

function travelBlock(ctx: Context, e: CalendarEvent): Block {
  const leave = e.start - e.travelMin;
  const reasons: Block['reasons'] = [
    { source: '予定', text: `${hhmm(e.start)}の「${e.title}」まで移動に${duration(e.travelMin)}かかります` },
  ];
  // 帰りに降る場合も、持って出る必要がある。
  const wet = (t: Minute) => (weatherAt(ctx, t)?.rainProb ?? 0) >= 50;
  if (wet(leave) || wet(e.start)) {
    reasons.push({ source: '天気', text: '雨の予報です。傘を持って出てください' });
  } else if (wet(e.end)) {
    reasons.push({ source: '天気', text: `終わる${hhmm(e.end)}ごろは雨の予報です。傘を持って出てください` });
  }
  return { kind: 'travel', title: `「${e.title}」へ出発する`, start: leave, end: e.start, score: 1, reasons };
}

function fixedBlocks(ctx: Context, bed: Minute): Block[] {
  const out: Block[] = [];
  for (const e of ctx.events) {
    out.push({
      kind: 'event', title: e.title, start: e.start, end: e.end, score: 1,
      reasons: [{ source: '予定', text: `${hhmm(e.end)}までの予定です` }],
    });
    if (e.travelMin > 0) out.push(travelBlock(ctx, e));
  }
  const sleepReasons: Block['reasons'] = [
    { source: '予定', text: `明日に備えると、${hhmm(bed)}の就寝で${duration(ctx.profile.sleepNeedMin)}以上眠れます` },
  ];
  if (ctx.sleep && sleepDebt(ctx) >= 60) {
    sleepReasons.push({ source: '睡眠', text: `昨夜は${duration(ctx.sleep.minutes)}と短めだったので、30分早めています` });
  }
  out.push({ kind: 'winddown', title: '寝る準備を始める', start: bed - 60, end: bed, score: 0.7, reasons: sleepReasons });
  out.push({ kind: 'sleep', title: '眠る', start: bed, end: bed + ctx.profile.sleepNeedMin, score: 1, reasons: sleepReasons });
  return out.filter((b) => b.end > b.start).sort((a, b) => a.start - b.start);
}

function findConflicts(fixed: Block[]): string[] {
  const real = fixed.filter((b) => b.kind === 'event' || b.kind === 'travel');
  const out: string[] = [];
  real.forEach((a, i) => real.slice(i + 1).forEach((b) => {
    if (b.start < a.end && a.start < b.end) {
      out.push(`${hhmm(b.start)}の${b.kind === 'travel' ? b.title : `「${b.title}」`}が、${a.kind === 'travel' ? a.title : `「${a.title}」`}と重なっています`);
    }
  }));
  return out;
}

/** 今から就寝までを組み、その先頭を「今の行動」とする。 */
export function makePlan(ctx: Context): Plan {
  const bed = bedtime(ctx);
  const fixed = fixedBlocks(ctx, bed);
  const blocks: Block[] = [];
  // 計画中に進む仮の状態。元の ctx は変更しない。
  let s: Context = { ...ctx, doneAt: { ...ctx.doneAt }, tasks: ctx.tasks.map((t) => ({ ...t })) };
  let t = ctx.now;

  while (t < bed + 1 || blocks.length === 0) {
    const active = fixed
      .filter((b) => b.start <= t && t < b.end)
      .sort((a, b) => PRIORITY[b.kind]! - PRIORITY[a.kind]! || b.start - a.start)[0];
    const nextStart = Math.min(...fixed.filter((b) => b.start > t).map((b) => b.start), bed + DAY);

    let block: Block;
    if (active) {
      // より優先度の高い予定が途中で始まるなら、そこで区切る。
      const cut = Math.min(...fixed
        .filter((b) => b.start > t && b.start < active.end && PRIORITY[b.kind]! > PRIORITY[active.kind]!)
        .map((b) => b.start), active.end);
      block = { ...active, start: t, end: cut };
    } else if (t >= bed + ctx.profile.sleepNeedMin) {
      block = { kind: 'free', title: '自由に過ごす', start: t, end: t + 30, score: 0, reasons: [] };
    } else {
      const gap = nextStart - t;
      block = candidates(s, t, gap)[0];
      // 細切れの残り時間は直前の行動に含める。
      if (block.kind === 'free' && gap - (block.end - t) < 5) block = { ...block, end: t + gap };
    }

    const prev = blocks.at(-1);
    if (prev && prev.kind === block.kind && prev.title === block.title && (block.kind === 'free' || block.kind === 'event')) {
      prev.end = block.end;
    } else {
      blocks.push(block);
    }
    s = advance(s, block);
    t = block.end;
    if (block.kind === 'sleep') break;
  }

  const missing: string[] = [];
  if (!ctx.sleep) missing.push('睡眠');
  if (ctx.steps === null) missing.push('歩数');
  if (ctx.weather.length === 0) missing.push('天気');
  return { now: blocks[0], blocks, bedtime: bed, conflicts: findConflicts(fixed), missing };
}

/** 行動を終えた後の状態。歩数は実機ではセンサー値で上書きされる。 */
export function advance(ctx: Context, b: Block): Context {
  const next: Context = { ...ctx, doneAt: { ...ctx.doneAt, [b.kind]: b.end } };
  if (b.kind === 'walk' || b.kind === 'move' || b.kind === 'travel') {
    next.lastActiveAt = b.end;
    if (b.kind === 'walk' && ctx.steps !== null) next.steps = ctx.steps + (b.end - b.start) * 100;
  }
  if (b.taskId) {
    next.tasks = ctx.tasks.map((x) => x.id === b.taskId
      ? { ...x, remainingMin: Math.max(0, x.remainingMin - (b.end - b.start)) } : x);
  }
  return next;
}

/** 「後で」を押した行動を休ませる分数。 */
export const LATER_MIN = 45;

/** ユーザーの反応を反映する。'done' は行動を終えた時点で呼ぶ。 */
export function respond(ctx: Context, b: Block, r: Response): Context {
  if (r === 'later') return { ...ctx, snoozedUntil: { ...ctx.snoozedUntil, [b.kind]: ctx.now + LATER_MIN } };
  const f = ctx.feedback[b.kind] ?? { done: 0, never: 0 };
  const feedback = { ...ctx.feedback, [b.kind]: { ...f, [r]: f[r] + 1 } };
  if (r === 'never') return { ...ctx, feedback, suppressedToday: [...ctx.suppressedToday, b.kind] };
  return { ...advance(ctx, b), feedback };
}

const PUSHABLE = new Set<Block['kind']>(['nap', 'walk', 'move', 'winddown']);
const MIN_INTERVAL = 90;

/**
 * 計画から予約する通知を選ぶ。出発は必ず送る。それ以外は上限と間隔の範囲で、
 * 強いものから選ぶ。データ更新のたびに呼び直し、予約を差し替える。
 */
export function schedulePushes(ctx: Context, plan: Plan): Push[] {
  const toPush = (b: Block): Push => ({ at: b.start, kind: b.kind, title: b.title, body: (b.kind === 'travel' ? b.reasons : b.reasons.slice(0, 1)).map((r) => r.text).join('。') });
  const isSent = (b: Block) => ctx.pushesSent.some((p) => p.kind === b.kind && Math.abs(p.at - b.start) < MIN_INTERVAL);
  const fresh = plan.blocks.filter((b) => (b.start > ctx.now || b === plan.now) && !isSent(b));

  // 計画ではなく予定から直接作る。前の予定と重なっていても出発は知らせる。
  const departures = ctx.events
    .filter((e) => e.travelMin > 0 && e.start - e.travelMin >= ctx.now)
    .map((e) => travelBlock(ctx, e))
    .filter((b) => !ctx.pushesSent.some((p) => p.kind === 'travel' && p.at === b.start));
  const sent = ctx.pushesSent.filter((p) => p.kind !== 'travel');
  const chosen: Block[] = [];
  for (const b of fresh.filter((x) => PUSHABLE.has(x.kind) && x.score >= 0.5).sort((a, c) => c.score - a.score)) {
    if (sent.length + chosen.length >= ctx.profile.maxPushes) break;
    const times = [...sent.map((p) => p.at), ...chosen.map((c) => c.start)];
    if (times.every((at) => Math.abs(at - b.start) >= MIN_INTERVAL)) chosen.push(b);
  }
  return [...departures, ...chosen].sort((a, b) => a.start - b.start).map(toPush);
}
