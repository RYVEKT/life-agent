import type { Context } from '../engine/types.ts';

/** 架空の1日。睡眠5時間、15時に重要な商談、16時から雨。 */
export function sampleDay(): Context {
  return {
    now: 420,
    profile: { mode: 'balance', typicalWake: 420, sleepNeedMin: 420, stepGoal: 8000, maxPushes: 3 },
    sleep: { minutes: 300, wake: 420 },
    steps: 300,
    lastActiveAt: 420,
    events: [
      { id: 'e1', title: '朝会', start: 570, end: 600, travelMin: 0, important: false },
      { id: 'e2', title: '企画レビュー', start: 660, end: 720, travelMin: 0, important: false },
      { id: 'e3', title: '商談', start: 900, end: 960, travelMin: 30, important: true },
    ],
    tasks: [
      { id: 't1', title: '提案書', remainingMin: 120, importance: 3, dueToday: true },
      { id: 't2', title: '経費精算', remainingMin: 30, importance: 1, dueToday: false },
    ],
    weather: Array.from({ length: 24 }, (_, h) => ({
      temp: h < 9 ? 12 : h < 17 ? 18 : 14,
      rainProb: h >= 16 ? 80 : 10,
    })),
    tomorrowFirstStart: 540,
    doneAt: {}, snoozedUntil: {}, suppressedToday: [], feedback: {}, pushesSent: [],
  };
}
