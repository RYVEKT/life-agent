import type { Block, Context, Kind, Minute, Reason } from './types.ts';
import { duration, energy, hhmm, preference, rainStart, sleepDebt, weatherAt } from './state.ts';

type Category = 'recovery' | 'activity' | 'focus' | 'meal';

const MODE_WEIGHT = {
  health: { recovery: 1.2, activity: 1.2, focus: 0.8, meal: 1 },
  balance: { recovery: 1, activity: 1, focus: 1, meal: 1 },
  performance: { recovery: 1, activity: 0.8, focus: 1.3, meal: 1 },
} as const;

const MEALS = [
  { kind: 'breakfast', title: '朝食をとる', from: 300, to: 570, min: 15, max: 20 },
  { kind: 'lunch', title: '昼食をとる', from: 690, to: 810, min: 20, max: 40 },
  { kind: 'dinner', title: '夕食をとる', from: 1080, to: 1230, min: 20, max: 45 },
] as const;

/** 時刻 t から gap 分の空きに置ける行動を、強さつきで返す。 */
export function candidates(ctx: Context, t: Minute, gap: number): Block[] {
  const out: Block[] = [];
  const available = (k: Kind) =>
    !ctx.suppressedToday.includes(k) && (ctx.snoozedUntil[k] ?? -1) <= t;
  const add = (
    kind: Kind, category: Category, title: string, minutes: number,
    score: number, reasons: Reason[], taskId?: string,
  ) => {
    if (!available(kind)) return;
    out.push({
      kind, title, start: t, end: t + minutes, reasons, taskId,
      score: score * MODE_WEIGHT[ctx.profile.mode][category] * preference(ctx, kind),
    });
  };

  const gapReason: Reason = { source: '予定', text: `次の区切り（${hhmm(t + gap)}）まで${duration(gap)}空いています` };
  const debt = sleepDebt(ctx);
  const sitting = t - ctx.lastActiveAt;

  for (const m of MEALS) {
    if (ctx.doneAt[m.kind] !== undefined || t < m.from || t >= m.to || gap < m.min) continue;
    add(m.kind, 'meal', m.title, Math.min(m.max, gap), 0.8, [
      { source: '時刻', text: `${hhmm(m.to)}を過ぎる前の食事どきです` }, gapReason,
    ]);
  }

  // 仮眠: 不足がある日だけ。夜の眠りに響かないよう15時までに終える。
  if (ctx.sleep && debt >= 60 && ctx.doneAt.nap === undefined && t >= 750 && t + 20 <= 900 && gap >= 25) {
    const key = ctx.events.find((e) => e.important && e.start > t);
    const reasons: Reason[] = [
      { source: '睡眠', text: `昨夜は${duration(ctx.sleep.minutes)}で、目安より${duration(debt)}短めです` }, gapReason,
    ];
    if (key) reasons.push({ source: '予定', text: `${hhmm(key.start)}から「${key.title}」があります` });
    add('nap', 'recovery', '20分だけ仮眠する', 20, 0.55 + Math.min(debt / 180, 1) * 0.3 + (key ? 0.1 : 0), reasons);
  }

  // 散歩: 天気が分かり、外に出やすい条件のときだけ。
  const w = weatherAt(ctx, t);
  const outdoorOk = w !== null && w.rainProb < 50 && w.temp >= 3 && w.temp < 31;
  const deficit = ctx.steps === null ? 0 : ctx.profile.stepGoal - ctx.steps;
  const walkedRecently = ctx.doneAt.walk !== undefined && t - ctx.doneAt.walk < 120;
  if (outdoorOk && deficit > 1000 && !walkedRecently && gap >= 15 && t < 1260) {
    const rain = rainStart(ctx, t);
    const reasons: Reason[] = [];
    if (rain !== null) reasons.push({ source: '天気', text: `${hhmm(rain)}ごろから雨の予報です。歩くなら今のうちです` });
    reasons.push({ source: '歩数', text: `目標まであと約${(Math.round(deficit / 100) * 100).toLocaleString('ja-JP')}歩です` });
    if (sitting >= 90) reasons.push({ source: '活動', text: `${duration(sitting)}ほど動いていません` });
    reasons.push(gapReason);
    add('walk', 'activity', '外を歩く', Math.min(20, gap),
      0.35 + Math.min(deficit / ctx.profile.stepGoal, 1) * 0.2 + (sitting >= 90 ? 0.15 : 0) + (rain !== null ? 0.2 : 0),
      reasons);
  }

  if (sitting >= 60 && gap >= 5) {
    const reasons: Reason[] = [{ source: '活動', text: `${duration(sitting)}ほど動いていません` }];
    if (w && !outdoorOk) {
      reasons.push({ source: '天気', text: w.rainProb >= 50 ? '外は雨の予報なので室内で' : `気温${w.temp}℃なので室内で` });
    }
    add('move', 'activity', '立って5分体を動かす', 5, 0.35 + Math.min((sitting - 60) / 120, 1) * 0.25, reasons);
  }

  const e = energy(ctx, t);
  const task = [...ctx.tasks]
    .filter((x) => x.remainingMin > 0)
    .sort((a, b) => Number(b.dueToday) - Number(a.dueToday) || b.importance - a.importance)[0];
  if (task && gap >= 20) {
    const minutes = Math.min(task.remainingMin, gap, 90);
    const reasons: Reason[] = [
      { source: 'タスク', text: `${task.dueToday ? '今日が期限で、' : ''}残り${duration(task.remainingMin)}です` }, gapReason,
    ];
    if (e >= 1) reasons.push({ source: '時刻', text: '1日の中で集中しやすい時間帯の目安です' });
    add('focus', 'focus', `「${task.title}」を進める`, minutes,
      (0.25 + task.importance * 0.1 + (task.dueToday ? 0.15 : 0)) * e * (sitting >= 90 ? 0.5 : 1), reasons, task.id);
  }

  out.push({
    kind: 'free', title: '自由に過ごす', start: t, end: t + Math.min(30, gap), score: 0.2,
    reasons: [{ source: '予定', text: '今すぐ必要なことはありません' }],
  });
  return out.sort((a, b) => b.score - a.score);
}
