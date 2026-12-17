/** 時刻はすべて「当日0時からの分」。翌日は1440以上になる。 */
export type Minute = number;

export type Kind =
  | 'event' | 'travel' | 'winddown' | 'sleep'
  | 'breakfast' | 'lunch' | 'dinner'
  | 'nap' | 'walk' | 'move' | 'focus' | 'free';

export type Mode = 'health' | 'balance' | 'performance';
export type Source = '睡眠' | '予定' | '天気' | '歩数' | '活動' | 'タスク' | '時刻';
export type Response = 'done' | 'later' | 'never';

export interface Reason { source: Source; text: string }

export interface CalendarEvent {
  id: string;
  title: string;
  start: Minute;
  end: Minute;
  /** 到着までの移動時間。0なら移動なし。 */
  travelMin: number;
  important: boolean;
}

export interface Task {
  id: string;
  title: string;
  remainingMin: number;
  importance: 1 | 2 | 3;
  dueToday: boolean;
}

export interface HourWeather { temp: number; rainProb: number }

export interface Profile {
  mode: Mode;
  typicalWake: Minute;
  sleepNeedMin: number;
  stepGoal: number;
  maxPushes: number;
}

export interface Context {
  now: Minute;
  profile: Profile;
  /** 取得できなければ null。推測で埋めない。 */
  sleep: { minutes: number; wake: Minute } | null;
  steps: number | null;
  lastActiveAt: Minute;
  events: CalendarEvent[];
  tasks: Task[];
  /** 当日0時から1時間ごと。空なら天気不明。 */
  weather: HourWeather[];
  tomorrowFirstStart: Minute | null;
  /** 種類ごとに最後に実行した時刻（当日分） */
  doneAt: Partial<Record<Kind, Minute>>;
  snoozedUntil: Partial<Record<Kind, Minute>>;
  suppressedToday: Kind[];
  feedback: Partial<Record<Kind, { done: number; never: number }>>;
  pushesSent: { at: Minute; kind: Kind }[];
}

export interface Block {
  kind: Kind;
  title: string;
  start: Minute;
  end: Minute;
  score: number;
  reasons: Reason[];
  taskId?: string;
}

export interface Plan {
  /** 今の行動。計画の先頭。 */
  now: Block;
  blocks: Block[];
  bedtime: Minute;
  conflicts: string[];
  missing: string[];
}

export interface Push { at: Minute; kind: Kind; title: string; body: string }
