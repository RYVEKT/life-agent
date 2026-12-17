import { makePlan, schedulePushes } from '../engine/plan.ts';
import { hhmm } from '../engine/state.ts';
import { sampleDay } from './sample.ts';

const ctx = sampleDay();
const plan = makePlan(ctx);
console.log(`就寝の目安 ${hhmm(plan.bedtime)}\n\n■ 今日の計画`);
for (const b of plan.blocks) {
  console.log(`${hhmm(b.start).padStart(5)}-${hhmm(b.end).padStart(5)}  ${b.title}  [${b.score.toFixed(2)}]`);
  for (const r of b.reasons) console.log(`               ${r.source}: ${r.text}`);
}
console.log('\n■ 通知');
for (const p of schedulePushes(ctx, plan)) console.log(`${hhmm(p.at).padStart(5)}  ${p.title} / ${p.body}`);
for (const c of plan.conflicts) console.log('重なり:', c);
