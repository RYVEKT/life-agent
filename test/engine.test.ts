import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Context, Kind } from '../src/engine/types.ts';
import { makePlan, respond, schedulePushes } from '../src/engine/plan.ts';
import { sampleDay } from '../src/sim/sample.ts';

const day = (o: Partial<Context> = {}): Context => ({ ...sampleDay(), ...o });
const kinds = (c: Context) => makePlan(c).blocks.map((b) => b.kind);
const at = (now: number, o: Partial<Context> = {}) => day({ now, lastActiveAt: now - 30, ...o });

test('起床から就寝まで、どの時刻でも答えが1つあり、計画に隙間も重なりもない', () => {
  for (let now = 420; now <= 1500; now += 5) {
    const { blocks, now: current } = makePlan(at(now));
    assert.equal(blocks[0], current);
    assert.equal(current.start, now);
    assert.ok(current.reasons.length > 0, `${now}: 理由がない`);
    blocks.forEach((b, i) => {
      assert.ok(b.end > b.start);
      if (i > 0) assert.equal(b.start, blocks[i - 1].end);
    });
  }
});

test('同じ入力なら同じ計画になり、入力を書き換えない', () => {
  const c = day(); const before = structuredClone(c);
  assert.deepEqual(makePlan(c), makePlan(c));
  assert.deepEqual(c, before);
});

test('仮眠は睡眠不足の日だけ、15時までに終わる', () => {
  const nap = makePlan(day()).blocks.find((b) => b.kind === 'nap');
  assert.ok(nap && nap.end <= 900);
  assert.ok(!kinds(day({ sleep: { minutes: 430, wake: 420 } })).includes('nap'));
});

test('欠けたデータを推測せず、欠けていると伝える', () => {
  const p = makePlan(day({ sleep: null, steps: null, weather: [] }));
  assert.deepEqual(p.missing, ['睡眠', '歩数', '天気']);
  const k = p.blocks.map((b) => b.kind);
  assert.ok(!k.includes('nap') && !k.includes('walk'));
});

test('雨・猛暑・厳寒では外の散歩を勧めない', () => {
  for (const w of [{ temp: 18, rainProb: 80 }, { temp: 35, rainProb: 0 }, { temp: -2, rainProb: 0 }]) {
    assert.ok(!kinds(day({ weather: Array(48).fill(w) })).includes('walk'));
  }
});

test('出発は上限に達していても、前の予定と重なっていても知らせる', () => {
  const c = day({ now: 800, pushesSent: [500, 600, 700].map((t) => ({ at: t, kind: 'walk' as Kind })) });
  c.events = [...c.events, { id: 'x', title: '延びた会議', start: 840, end: 885, travelMin: 0, important: false }];
  const p = makePlan(c);
  const pushes = schedulePushes(c, p);
  assert.deepEqual(pushes.map((x) => [x.kind, x.at]), [['travel', 870]]);
  assert.match(pushes[0].body, /傘/);
  assert.equal(p.conflicts.length, 1);
});

test('通知は上限と90分間隔を守り、予定中と就寝後には出ない', () => {
  for (let now = 420; now < 1410; now += 15) {
    const c = at(now); const p = schedulePushes(c, makePlan(c)).filter((x) => x.kind !== 'travel');
    assert.ok(p.length <= 3);
    p.forEach((x, i) => {
      if (i > 0) assert.ok(x.at - p[i - 1].at >= 90);
      assert.ok(x.at < 1410);
      assert.ok(!c.events.some((e) => e.start <= x.at && x.at < e.end));
    });
  }
});

test('「後で」は休ませ、「不要」は今日出さず、以後の強さも下げる', () => {
  const c = day({ now: 780, lastActiveAt: 760, doneAt: { lunch: 760 } });
  const first = makePlan(c).now;
  assert.equal(first.kind, 'nap');
  assert.notEqual(makePlan(respond(c, first, 'later')).now.kind, 'nap');
  const never = respond(c, first, 'never');
  assert.ok(!kinds(never).includes('nap'));
  const score = makePlan({ ...never, suppressedToday: [] }).blocks.find((b) => b.kind === 'nap')?.score ?? 0;
  assert.ok(score < first.score);
});

test('「やった」でタスクの残り時間が減る', () => {
  const c = day({ now: 615, lastActiveAt: 610 }); const b = makePlan(c).now;
  assert.equal(b.kind, 'focus');
  assert.equal(respond(c, b, 'done').tasks[0].remainingMin, 120 - (b.end - b.start));
});

test('医療目的と受け取られる言葉を使わない', () => {
  const banned = /診断|治療|予防|症状|兆候|疾病|疾患|病気|熱中症|障害|リスク|異常/;
  for (const temp of [-5, 18, 38]) for (const minutes of [120, 300, 480]) {
    const c = day({ sleep: { minutes, wake: 420 }, weather: Array(48).fill({ temp, rainProb: 20 }) });
    const p = makePlan(c);
    assert.doesNotMatch(JSON.stringify([p, schedulePushes(c, p)]), banned);
  }
});
