import type { Context, HourWeather, Kind, Minute } from './types.ts';

export const DAY = 1440;

export function hhmm(t: Minute): string {
  const m = ((Math.round(t) % DAY) + DAY) % DAY;
  return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`;
}

export function duration(min: number): string {
  const h = Math.floor(min / 60);
  const m = Math.round(min % 60);
  if (h === 0) return `${m}分`;
  return m === 0 ? `${h}時間` : `${h}時間${m}分`;
}

export function sleepDebt(ctx: Context): number {
  return ctx.sleep ? Math.max(0, ctx.profile.sleepNeedMin - ctx.sleep.minutes) : 0;
}

/** 明日の最初の予定から逆算した就寝時刻。不足が大きい日は30分早める。 */
export function bedtime(ctx: Context): Minute {
  const { typicalWake, sleepNeedMin } = ctx.profile;
  const prep = 75;
  const wake = ctx.tomorrowFirstStart === null
    ? typicalWake
    : Math.min(typicalWake, ctx.tomorrowFirstStart - prep);
  return wake + DAY - sleepNeedMin - (sleepDebt(ctx) >= 60 ? 30 : 0);
}

/**
 * 集中しやすさの目安（0.5〜1.15）。起床からの経過時間と睡眠不足による仮の式で、
 * 検証済みの指標ではない。
 */
export function energy(ctx: Context, t: Minute): number {
  const wake = ctx.sleep?.wake ?? ctx.profile.typicalWake;
  const awake = (t - wake) / 60;
  const base = awake < 1 ? 0.8 : awake < 5.5 ? 1.15 : awake < 8 ? 0.75 : awake < 11 ? 1 : 0.6;
  return Math.max(0.5, base - Math.min(sleepDebt(ctx) / 180, 1) * 0.15);
}

export function weatherAt(ctx: Context, t: Minute): HourWeather | null {
  return ctx.weather[Math.floor(t / 60)] ?? null;
}

/** 今は降っておらず、3時間以内に降り出すなら、その時刻。 */
export function rainStart(ctx: Context, t: Minute): Minute | null {
  const current = weatherAt(ctx, t);
  if (!current || current.rainProb >= 50) return null;
  for (let h = Math.floor(t / 60) + 1; h * 60 <= t + 180; h++) {
    if ((ctx.weather[h]?.rainProb ?? 0) >= 50) return h * 60;
  }
  return null;
}

/** 反応から求める倍率。反応がなければ1。 */
export function preference(ctx: Context, kind: Kind): number {
  const f = ctx.feedback[kind] ?? { done: 0, never: 0 };
  const rate = (f.done + 2) / (f.done + f.never + 4);
  return Math.min(1.5, Math.max(0.4, rate * 2));
}
