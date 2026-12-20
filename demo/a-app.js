'use strict';

// 段階A用アプリ。判断エンジン（engine）と提案トラッカー（tracker）はビルド時にこの前へ埋め込まれる。
const STORAGE_KEY = 'life-agent-amode-v1';
const PROPOSAL_SET = new Set(PROPOSAL_KINDS);
const STALE_WEATHER_MS = 3 * 60 * 60 * 1000;
const WEATHER_RETRY_MS = 10 * 60 * 1000;

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function calendarKey(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
// 朝4時で日を区切る。0時〜4時は前日の続きとして扱い、時刻は前日0時からの分（1440以上）になる。
function dateKey(d = new Date()) {
  return programDay(calendarKey(d), d.getHours() * 60 + d.getMinutes()).date;
}
function nowMinute(d = new Date()) {
  return programDay(calendarKey(d), d.getHours() * 60 + d.getMinutes()).now;
}
function parseTime(v) {
  if (!/^\d{2}:\d{2}$/.test(v || '')) return null;
  const [h, m] = v.split(':').map(Number);
  if (h > 23 || m > 59) return null;
  return h * 60 + m;
}
function timeValue(min) {
  if (min === null || min === undefined) return '';
  const m = ((Math.round(min) % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}
function clockLabel(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}
function download(name, text, type) {
  const blob = new Blob([text], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = name;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ---------- 保存 ----------

function defaultStore() {
  return {
    version: 1,
    profile: { mode: 'balance', typicalWake: 420, sleepNeedMin: 420, stepGoal: 8000, maxPushes: 3 },
    feedback: {},
    programStart: null,
    location: { lat: 35.6812, lon: 139.7671 },
    days: {},
  };
}
function normalizeStore(raw) {
  const base = defaultStore();
  if (!raw || typeof raw !== 'object' || !raw.days || typeof raw.days !== 'object') return base;
  return {
    ...base,
    ...raw,
    profile: { ...base.profile, ...(raw.profile || {}) },
    feedback: raw.feedback && typeof raw.feedback === 'object' ? raw.feedback : {},
    location: { ...base.location, ...(raw.location || {}) },
    days: raw.days,
  };
}
function loadStore() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? normalizeStore(JSON.parse(raw)) : defaultStore();
  } catch {
    return defaultStore();
  }
}
function save() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
  } catch {
    pushBanner('warn', 'ブラウザに保存できませんでした（プライベートモードや容量不足の可能性があります）');
  }
}
function blankDay() {
  return {
    sleep: null,
    steps: null,
    events: [],
    tasks: [],
    tomorrowFirstStart: null,
    weather: [],
    weatherFetchedAt: 0,
    weatherTriedAt: 0,
    lastActiveAt: null,
    doneAt: {},
    snoozedUntil: {},
    suppressedToday: [],
    pushesSent: [],
    proposals: [],
    nightly: { satisfied: null, memo: '', recordedAt: null },
    morningSavedAt: null,
  };
}
function getDay(key = dateKey()) {
  if (!store.days[key]) store.days[key] = blankDay();
  const day = store.days[key];
  const b = blankDay();
  for (const k of Object.keys(b)) if (day[k] === undefined) day[k] = b[k];
  if (!day.nightly) day.nightly = b.nightly;
  if (day.nightly.recordedAt === undefined) day.nightly.recordedAt = null;
  return day;
}

let store = loadStore();
let weatherError = '';
let transientBanners = [];
let formKey = null;
const nightlyAutoOpened = new Set();

function pushBanner(kind, text) {
  transientBanners.push([kind, text]);
  setTimeout(() => {
    transientBanners = transientBanners.filter((b) => b[1] !== text);
    render();
  }, 6000);
}

// ---------- 計画と提案の記録 ----------

function contextFor(day, now) {
  return {
    now,
    profile: store.profile,
    sleep: day.sleep,
    steps: day.steps,
    lastActiveAt: day.lastActiveAt ?? now,
    events: day.events,
    tasks: day.tasks,
    weather: day.weather,
    tomorrowFirstStart: day.tomorrowFirstStart,
    doneAt: day.doneAt,
    snoozedUntil: day.snoozedUntil,
    suppressedToday: day.suppressedToday,
    feedback: store.feedback,
    pushesSent: day.pushesSent,
  };
}
function writeBack(day, ctx) {
  day.doneAt = ctx.doneAt;
  day.snoozedUntil = ctx.snoozedUntil;
  day.suppressedToday = ctx.suppressedToday;
  day.pushesSent = ctx.pushesSent;
  day.tasks = ctx.tasks;
  day.steps = ctx.steps;
  day.lastActiveAt = ctx.lastActiveAt;
  store.feedback = ctx.feedback;
}

function computePlan(now) {
  const key = dateKey();
  const day = getDay(key);
  let dirty = false;
  let ctx = contextFor(day, now);
  let plan = makePlan(ctx);

  if (day.morningSavedAt) {
    // 本来の通知予約を再現する。時刻を過ぎた予約は「送信済み」として数え、残りの通知を選び直す。
    const pushes = schedulePushes(ctx, plan);
    const passed = pushes.filter((p) => p.at <= now);
    if (passed.length) {
      ctx = { ...ctx, pushesSent: [...ctx.pushesSent, ...passed.map((p) => ({ at: p.at, kind: p.kind }))] };
      plan = makePlan(ctx);
      writeBack(day, ctx);
      dirty = true;
    }
    const next = trackNow(day.proposals, plan.now, now);
    if (JSON.stringify(next) !== JSON.stringify(day.proposals)) {
      day.proposals = next;
      dirty = true;
    }
  }
  return { day, key, ctx, plan, futurePushes: schedulePushes(ctx, plan), dirty };
}

function answer(block, response) {
  const now = nowMinute();
  const key = dateKey();
  const day = getDay(key);
  const ctx = contextFor(day, now);
  const next = respond(ctx, block, response);
  writeBack(day, next);
  day.proposals = resolveProposal(day.proposals, block, response, now);
  save();
  render();
}

// ---------- 画面 ----------

function makeButton(label, fn, cls) {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = label;
  b.onclick = fn;
  if (cls) b.className = cls;
  return b;
}
function row(when, title, sub, cls) {
  const li = document.createElement('li');
  const t = document.createElement('time');
  const d = document.createElement('div');
  t.textContent = when;
  d.textContent = title;
  if (cls) d.className = cls;
  if (sub) {
    const s = document.createElement('small');
    s.textContent = sub;
    d.append(s);
  }
  li.append(t, d);
  return li;
}

function render() {
  const now = nowMinute();
  const { day, key, ctx, plan, futurePushes, dirty } = computePlan(now);
  if (dirty) save();

  if (formKey !== key) {
    formKey = key;
    fillMorningForm();
    fillNightlyForm();
  }

  // 0時〜4時も前日の日付を出す（記録は前日分になる）
  const [ky, km, kd] = key.split('-').map(Number);
  const wd = ['日', '月', '火', '水', '木', '金', '土'][new Date(Date.UTC(ky, km - 1, kd)).getUTCDay()];
  $('todayLabel').textContent = `${ky}年${km}月${kd}日（${wd}）`;
  $('clock').textContent = `いま ${hhmm(now)}`;

  let badge = '開始前';
  if (store.programStart) {
    const diff = Math.round((Date.parse(`${key}T00:00:00Z`) - Date.parse(`${store.programStart}T00:00:00Z`)) / 86400000) + 1;
    if (diff >= 1 && diff <= PROGRAM_DAYS) badge = `A ${diff}日目 / ${PROGRAM_DAYS}`;
    else if (diff > PROGRAM_DAYS) badge = 'A期間終了';
    else badge = `開始まで ${1 - diff}日`;
  }
  $('dayBadge').textContent = badge;

  const banners = [];
  if (!day.morningSavedAt) banners.push(['', 'まず「今日の入力」を保存してください。']);
  if (now >= 20 * 60 && !day.nightly.recordedAt) banners.push(['warn', '夜の記録がまだです（1分で終わります）。']);
  if (now >= 20 * 60 && !day.nightly.recordedAt && !nightlyAutoOpened.has(key)) {
    nightlyAutoOpened.add(key);
    $('nightlyBox').open = true;
  }
  for (const c of plan.conflicts) banners.push(['warn', c]);
  if (plan.missing.length) banners.push(['', `${plan.missing.join('・')}のデータがないため、関係する提案は控えています。`]);
  if (weatherError) banners.push(['', `天気を取得できませんでした（${weatherError}）。天気なしとして表示しています。`]);
  for (const b of transientBanners) banners.push(b);
  $('banners').replaceChildren(...banners.map(([cls, text]) => {
    const p = document.createElement('p');
    p.className = `note ${cls}`.trim();
    p.textContent = text;
    return p;
  }));

  const n = plan.now;
  $('title').textContent = n.title;
  $('until').textContent = `${hhmm(n.start)}–${hhmm(n.end)}（${duration(n.end - n.start)}）`;
  $('why').replaceChildren(...n.reasons.map((r) => {
    const li = document.createElement('li');
    const b = document.createElement('b');
    const s = document.createElement('span');
    b.textContent = r.source;
    s.textContent = r.text;
    li.append(b, s);
    return li;
  }));

  const acts = [];
  if (PROPOSAL_SET.has(n.kind) && day.morningSavedAt) {
    acts.push(
      makeButton('やった', () => answer(n, 'done'), 'main'),
      makeButton('後で', () => answer(n, 'later')),
      makeButton('いらない', () => answer(n, 'never')),
    );
  }
  $('acts').replaceChildren(...acts);

  $('next').replaceChildren(...plan.blocks.slice(1).map((b) => row(
    `${hhmm(b.start)}–${hhmm(b.end)}`, b.title, '', b.kind === 'free' ? 'free' : '',
  )));

  $('push').replaceChildren(...(futurePushes.length
    ? futurePushes.map((p) => row(`${hhmm(p.at)} 予定`, p.title, p.body))
    : [row('', '残りの通知はありません')]));

  renderSummary();
}

function renderSummary() {
  const el = $('summary');
  if (!store.programStart) {
    el.innerHTML = '<p class="hint">検証開始日が未設定です。朝の入力を保存するか、設定で開始日を入れてください。</p>';
    return;
  }
  const inputs = [];
  for (const key of dateRange(store.programStart, PROGRAM_DAYS)) {
    const d = store.days[key];
    if (!d) continue;
    inputs.push({
      date: key,
      proposals: d.proposals || [],
      satisfied: d.nightly ? d.nightly.satisfied : null,
      nightlyRecorded: !!(d.nightly && d.nightly.recordedAt),
      morningRecorded: !!d.morningSavedAt,
      memo: d.nightly ? d.nightly.memo || '' : '',
    });
  }
  const s = summarizeProgram(store.programStart, inputs);
  const rateText = s.rate === null ? '—' : `${(s.rate * 100).toFixed(1)}%（${s.done} / ${s.proposals}件）`;
  const checks = [
    [s.rate !== null && s.rate >= PASS_RATE, '提案実行率 30%以上', rateText],
    [s.satisfiedDays >= PASS_SATISFIED_DAYS, '「納得した」が10日以上', `${s.satisfiedDays} / 14日`],
    [s.nightlyRecordedDays >= PROGRAM_DAYS, '夜の記録が14日分', `${s.nightlyRecordedDays} / 14日`],
  ];
  let verdict = '<p class="hint">合格判定は14日分の夜の記録がそろった時点で表示されます。</p>';
  if (s.passed) verdict = '<p class="verdict ok">合格ラインを満たしています。</p>';
  else if (s.nightlyRecordedDays >= PROGRAM_DAYS) verdict = '<p class="verdict ng">合格ライン未達です。提案の中身を修正して再検証します（最大2回）。</p>';

  const today = dateKey();
  const interimStart = addDays(store.programStart, INTERIM_DAYS - 1);
  let interimHtml = '';
  if (today >= interimStart) {
    const im = summarizeInterim(store.programStart, inputs);
    const imRate = im.rate === null ? '—' : `${(im.rate * 100).toFixed(1)}%（${im.done} / ${im.proposals}件）`;
    interimHtml = `
      <h3>中間集計（7日目・変更なし）</h3>
      <ul class="checks">
        <li class="${im.rate !== null && im.rate >= PASS_RATE ? 'ok' : ''}"><span>${im.rate !== null && im.rate >= PASS_RATE ? '✓' : '・'} 提案実行率 30%以上</span><b>${esc(imRate)}</b></li>
        <li><span>・ 「納得した」日数</span><b>${im.satisfiedDays} / ${INTERIM_DAYS}日</b></li>
        <li><span>・ 夜の記録</span><b>${im.nightlyRecordedDays} / ${INTERIM_DAYS}日</b></li>
        <li><span>・ 朝の入力</span><b>${im.morningRecordedDays} / ${INTERIM_DAYS}日</b></li>
      </ul>
      <p class="hint">中間集計では合否は出しません。ルールと閾値は14日間固定です。</p>`;
  }
  const rows = s.days.map((day, i) => {
    const isFuture = day.date > today;
    const rate = day.stats.rate === null ? '—' : `${Math.round(day.stats.rate * 100)}%`;
    const sat = day.satisfied === true ? 'はい' : day.satisfied === false ? 'いいえ' : '—';
    return `<tr class="${isFuture ? 'future' : ''}">
      <td>${i + 1}日目<small>${day.date.slice(5)}</small></td>
      <td>${day.stats.proposals === 0 ? '—' : `${day.stats.done} / ${day.stats.proposals}`}</td>
      <td>${rate}</td>
      <td>${sat}</td>
      <td>${day.nightlyRecorded ? '済' : '—'}</td>
      <td>${day.morningRecorded ? '済' : '—'}</td>
    </tr>`;
  }).join('');

  el.innerHTML = `
    <p class="hint">対象期間: ${esc(store.programStart)} 〜 ${esc(addDays(store.programStart, PROGRAM_DAYS - 1))}</p>
    <ul class="checks">${checks.map(([ok, label, value]) =>
      `<li class="${ok ? 'ok' : ''}"><span>${ok ? '✓' : '・'} ${esc(label)}</span><b>${esc(value)}</b></li>`).join('')}</ul>
    ${verdict}
    ${interimHtml}
    <div class="tableWrap"><table>
      <thead><tr><th>日</th><th>実行/提示</th><th>実行率</th><th>納得</th><th>夜</th><th>朝</th></tr></thead>
      <tbody>${rows}</tbody>
    </table></div>
    <p class="hint">提案＝「今の行動」として出た候補（食事・仮眠・散歩・5分運動・集中）。freeと固定の予定・移動・就寝準備・睡眠は数えません。未反応と途中で差し替わった提案は未実行として分母に入ります。</p>
  `;
}

// ---------- 朝の入力 ----------

function addEventRow(ev = {}) {
  const row = document.createElement('div');
  row.className = 'editRow';
  row.innerHTML = `
    <input class="ev-title" type="text" placeholder="予定名" aria-label="予定名">
    <div class="inline">
      <label class="mini">開始<input class="ev-start" type="time"></label>
      <label class="mini">終了<input class="ev-end" type="time"></label>
    </div>
    <div class="inline">
      <label class="mini">移動(分)<input class="ev-travel" type="number" inputmode="numeric" min="0" max="600" step="5"></label>
      <label class="mini chk"><input class="ev-important" type="checkbox"> 重要</label>
      <button type="button" class="small ev-del">削除</button>
    </div>`;
  row.querySelector('.ev-title').value = ev.title || '';
  row.querySelector('.ev-start').value = timeValue(ev.start);
  row.querySelector('.ev-end').value = timeValue(ev.end);
  row.querySelector('.ev-travel').value = ev.travelMin ?? 0;
  row.querySelector('.ev-important').checked = !!ev.important;
  row.querySelector('.ev-del').onclick = () => row.remove();
  $('eventRows').append(row);
}

function addTaskRow(task = {}) {
  const row = document.createElement('div');
  row.className = 'editRow';
  row.innerHTML = `
    <input class="tk-title" type="text" placeholder="タスク名" aria-label="タスク名">
    <div class="inline">
      <label class="mini">残り(分)<input class="tk-remaining" type="number" inputmode="numeric" min="5" max="600" step="5"></label>
      <label class="mini">重要度<select class="tk-importance"><option value="1">1</option><option value="2">2</option><option value="3">3</option></select></label>
      <label class="mini chk"><input class="tk-due" type="checkbox"> 今日が期限</label>
      <button type="button" class="small tk-del">削除</button>
    </div>`;
  row.querySelector('.tk-title').value = task.title || '';
  row.querySelector('.tk-remaining').value = task.remainingMin ?? 30;
  row.querySelector('.tk-importance').value = String(task.importance ?? 2);
  row.querySelector('.tk-due').checked = !!task.dueToday;
  row.querySelector('.tk-del').onclick = () => row.remove();
  $('taskRows').append(row);
}

function fillMorningForm() {
  const day = getDay();
  $('morningStatus').textContent = day.morningSavedAt
    ? `保存済み（${clockLabel(day.morningSavedAt)}）。変更したらもう一度保存してください。`
    : '未入力です。朝のうちに保存してください（1分目標）。';
  if (day.sleep) {
    $('m-sleep-h').value = String(Math.floor(day.sleep.minutes / 60));
    $('m-sleep-m').value = String(day.sleep.minutes % 60);
    $('m-wake').value = timeValue(day.sleep.wake);
  } else {
    $('m-sleep-h').value = '';
    $('m-sleep-m').value = '';
    $('m-wake').value = '';
  }
  $('m-steps').value = day.steps === null ? '' : String(day.steps);
  $('m-tomorrow').value = day.tomorrowFirstStart === null ? '' : timeValue(day.tomorrowFirstStart);
  $('eventRows').replaceChildren();
  for (const ev of day.events) addEventRow(ev);
  $('taskRows').replaceChildren();
  for (const t of day.tasks) addTaskRow(t);
}

function collectMorning() {
  const errors = [];
  const sh = $('m-sleep-h').value.trim();
  const sm = $('m-sleep-m').value.trim();
  const hours = sh === '' ? NaN : Number(sh);
  const mins = sm === '' ? 0 : Number(sm);
  if (!Number.isInteger(hours) || hours < 0 || hours > 16 || !Number.isInteger(mins) || mins < 0 || mins > 59) {
    errors.push('睡眠時間を入力してください（時間と分）');
  }
  const sleepMin = (Number.isFinite(hours) ? hours : 0) * 60 + (Number.isFinite(mins) ? mins : 0);
  if (sleepMin <= 0) errors.push('睡眠時間を入力してください');
  const wake = parseTime($('m-wake').value);
  if (wake === null) errors.push('起床時刻を入力してください');
  const stepsRaw = $('m-steps').value.trim();
  const steps = Number(stepsRaw);
  if (stepsRaw === '' || !Number.isInteger(steps) || steps < 0) errors.push('歩数を0以上の整数で入力してください');
  const tomorrowRaw = $('m-tomorrow').value;
  const tomorrow = tomorrowRaw ? parseTime(tomorrowRaw) : null;
  if (tomorrowRaw && tomorrow === null) errors.push('明日の最初の予定時刻が不正です');

  const events = [];
  for (const row of $('eventRows').children) {
    const title = row.querySelector('.ev-title').value.trim();
    const s = parseTime(row.querySelector('.ev-start').value);
    const e = parseTime(row.querySelector('.ev-end').value);
    const imp = row.querySelector('.ev-important').checked;
    const travelRaw = row.querySelector('.ev-travel').value.trim();
    if (!title && !row.querySelector('.ev-start').value && !row.querySelector('.ev-end').value) continue;
    const travelMin = travelRaw === '' ? 0 : Number(travelRaw);
    if (!title) { errors.push('予定名を入力してください'); continue; }
    if (s === null || e === null) { errors.push(`「${title}」の開始・終了時刻を入力してください`); continue; }
    if (e <= s) { errors.push(`「${title}」の終了は開始より後にしてください`); continue; }
    if (!Number.isInteger(travelMin) || travelMin < 0 || travelMin > 600) { errors.push(`「${title}」の移動時間は0〜600分にしてください`); continue; }
    events.push({ id: `e${events.length + 1}`, title, start: s, end: e, travelMin, important: imp });
  }
  events.sort((a, b) => a.start - b.start);

  const tasks = [];
  for (const row of $('taskRows').children) {
    const title = row.querySelector('.tk-title').value.trim();
    const remRaw = row.querySelector('.tk-remaining').value.trim();
    if (!title && remRaw === '') continue;
    const remainingMin = Number(remRaw);
    const importance = Number(row.querySelector('.tk-importance').value);
    if (!title) { errors.push('タスク名を入力してください'); continue; }
    if (!Number.isInteger(remainingMin) || remainingMin < 5 || remainingMin > 600) { errors.push(`「${title}」の残り時間は5〜600分にしてください`); continue; }
    if (![1, 2, 3].includes(importance)) { errors.push(`「${title}」の重要度が不正です`); continue; }
    tasks.push({ id: `t${tasks.length + 1}`, title, remainingMin, importance, dueToday: row.querySelector('.tk-due').checked });
  }

  return { errors, data: { sleepMin, wake, steps, tomorrow, events, tasks } };
}

$('addEvent').onclick = () => addEventRow();
$('addTask').onclick = () => addTaskRow();
$('morningForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const { errors, data } = collectMorning();
  if (errors.length) {
    $('morningStatus').textContent = errors.join(' / ');
    $('morningBox').open = true;
    return;
  }
  const key = dateKey();
  const day = getDay(key);
  const wasSaved = !!day.morningSavedAt;
  day.sleep = { minutes: data.sleepMin, wake: data.wake };
  day.steps = data.steps;
  day.events = data.events;
  day.tasks = data.tasks;
  day.tomorrowFirstStart = data.tomorrow;
  if (!wasSaved || day.lastActiveAt === null) day.lastActiveAt = data.wake;
  day.morningSavedAt = new Date().toISOString();
  if (!store.programStart) store.programStart = key;
  save();
  fillMorningForm();
  fillSettings();
  $('morningBox').open = false;
  render();
  fetchWeather();
});

// ---------- 夜の記録 ----------

function fillNightlyForm() {
  const day = getDay();
  const n = day.nightly;
  for (const el of document.querySelectorAll('input[name="sat"]')) {
    el.checked = n.satisfied === null || n.satisfied === undefined ? false : (el.value === 'yes') === n.satisfied;
  }
  $('n-memo').value = n.memo || '';
  $('nightlyStatus').textContent = n.recordedAt ? `記録済み（${clockLabel(n.recordedAt)}）` : 'まだ記録していません。';
}

$('saveNightly').onclick = () => {
  const key = dateKey();
  const day = getDay(key);
  const sel = document.querySelector('input[name="sat"]:checked');
  const satisfied = sel ? sel.value === 'yes' : null;
  const memo = $('n-memo').value.trim();
  if (satisfied === null && memo === '') {
    $('nightlyStatus').textContent = '「納得したか」を選ぶか、メモを入力してください。';
    return;
  }
  day.nightly = { satisfied, memo, recordedAt: new Date().toISOString() };
  save();
  fillNightlyForm();
  $('nightlyBox').open = false;
  render();
};

// ---------- 設定・エクスポート ----------

function fillSettings() {
  const p = store.profile;
  $('s-mode').value = p.mode;
  $('s-typicalWake').value = timeValue(p.typicalWake);
  $('s-sleepNeed').value = String(p.sleepNeedMin);
  $('s-stepGoal').value = String(p.stepGoal);
  $('s-start').value = store.programStart || '';
  $('s-lat').value = String(store.location.lat);
  $('s-lon').value = String(store.location.lon);
}

$('saveSettings').onclick = () => {
  const mode = $('s-mode').value;
  const typicalWake = parseTime($('s-typicalWake').value);
  const sleepNeedMin = Number($('s-sleepNeed').value);
  const stepGoal = Number($('s-stepGoal').value);
  const startRaw = $('s-start').value;
  const lat = Number($('s-lat').value);
  const lon = Number($('s-lon').value);
  const errors = [];
  if (!['balance', 'health', 'performance'].includes(mode)) errors.push('優先することが不正です');
  if (typicalWake === null) errors.push('通常の起床時刻が不正です');
  if (!Number.isInteger(sleepNeedMin) || sleepNeedMin < 240 || sleepNeedMin > 720) errors.push('必要な睡眠時間は240〜720分にしてください');
  if (!Number.isInteger(stepGoal) || stepGoal < 1000 || stepGoal > 50000) errors.push('歩数目標は1000〜50000歩にしてください');
  if (startRaw && !/^\d{4}-\d{2}-\d{2}$/.test(startRaw)) errors.push('検証開始日が不正です');
  if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lon) || lon < -180 || lon > 180) errors.push('緯度・経度が不正です');
  if (errors.length) {
    $('settingsStatus').textContent = errors.join(' / ');
    return;
  }
  const moved = lat !== store.location.lat || lon !== store.location.lon;
  store.profile = { ...store.profile, mode, typicalWake, sleepNeedMin, stepGoal };
  store.programStart = startRaw || null;
  store.location = { lat, lon };
  if (moved) {
    // 地点を変えたら、その日の天気を新地点で取り直す
    const today = getDay();
    today.weather = [];
    today.weatherFetchedAt = 0;
  }
  save();
  fillSettings();
  $('settingsStatus').textContent = '保存しました。';
  render();
  if (moved) fetchWeather(true);
  else fetchWeather();
};

$('exportJson').onclick = () => {
  download(`life-agent-a-${dateKey()}.json`, JSON.stringify(store, null, 2), 'application/json');
};

$('exportCsv').onclick = () => {
  const header = ['日付', '提示数', '実行数', '実行率', '納得', '夜の記録', '朝の入力', '改善メモ'];
  const quote = (v) => `"${String(v).replace(/"/g, '""')}"`;
  const lines = [header.map(quote).join(',')];
  if (store.programStart) {
    for (const key of dateRange(store.programStart, PROGRAM_DAYS)) {
      const d = store.days[key];
      if (!d) {
        lines.push([key, 0, 0, '', '', '未', '未', ''].map(quote).join(','));
        continue;
      }
      const s = dayStats(d.proposals || []);
      const n = d.nightly || {};
      lines.push([
        key,
        s.proposals,
        s.done,
        s.rate === null ? '' : `${(s.rate * 100).toFixed(1)}%`,
        n.satisfied === true ? 'はい' : n.satisfied === false ? 'いいえ' : '',
        n.recordedAt ? '済' : '未',
        d.morningSavedAt ? '済' : '未',
        n.memo || '',
      ].map(quote).join(','));
    }
  }
  download(`life-agent-a-${dateKey()}.csv`, `\uFEFF${lines.join('\r\n')}`, 'text/csv');
};

$('importJson').onchange = async (e) => {
  const file = e.target.files && e.target.files[0];
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    if (!data || typeof data !== 'object' || !data.days || typeof data.days !== 'object') throw new Error('形式が違います');
    if (!confirm('今のデータを、読み込んだ内容で置き換えます。よろしいですか？')) {
      e.target.value = '';
      return;
    }
    store = normalizeStore(data);
    save();
    formKey = null;
    fillMorningForm();
    fillNightlyForm();
    fillSettings();
    render();
  } catch (err) {
    alert(`読み込めませんでした: ${err && err.message ? err.message : err}`);
  }
  e.target.value = '';
};

$('clearAll').onclick = () => {
  if (!confirm('すべての入力・記録・学習を削除します。元に戻せません。')) return;
  store = defaultStore();
  save();
  formKey = null;
  fillMorningForm();
  fillNightlyForm();
  fillSettings();
  render();
};

// ---------- 天気（Open-Meteo） ----------

async function fetchWeather(force = false) {
  const key = dateKey();
  // 0時〜4時は前日の続き。Open-Meteoの「今日」は暦の翌日になるため、前日の天気を上書きしない。
  if (key !== calendarKey()) return;
  const day = getDay(key);
  const nowMs = Date.now();
  if (!force && day.weather.length > 0 && nowMs - day.weatherFetchedAt < STALE_WEATHER_MS) return;
  if (!force && day.weatherTriedAt && nowMs - day.weatherTriedAt < WEATHER_RETRY_MS) return;
  day.weatherTriedAt = nowMs;
  save();
  const { lat, lon } = store.location;
  const params = new URLSearchParams({
    latitude: String(lat),
    longitude: String(lon),
    hourly: 'temperature_2m,precipitation_probability',
    timezone: 'auto',
    forecast_days: '1',
  });
  try {
    const res = await fetch(`https://api.open-meteo.com/v1/forecast?${params}`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    const temps = data && data.hourly && data.hourly.temperature_2m;
    const probs = data && data.hourly && data.hourly.precipitation_probability;
    if (!Array.isArray(temps) || !Array.isArray(probs) || temps.length < 24 || probs.length < 24) {
      throw new Error('時間ごとのデータがありません');
    }
    const weather = [];
    for (let h = 0; h < 24; h++) {
      const temp = temps[h];
      const rainProb = probs[h];
      if (typeof temp !== 'number' || typeof rainProb !== 'number') throw new Error('データに欠損があります');
      weather.push({ temp: Math.round(temp), rainProb: Math.round(rainProb) });
    }
    const target = getDay(key);
    target.weather = weather;
    target.weatherFetchedAt = Date.now();
    weatherError = '';
    save();
  } catch (err) {
    weatherError = err && err.message ? err.message : String(err);
    // 取得失敗時は既存の天気データを残し、なければ空（欠損）のまま。推測では埋めない。
  }
  render();
}

// ---------- 初期化 ----------

fillMorningForm();
formKey = dateKey();
fillNightlyForm();
fillSettings();
render();
fetchWeather();
setInterval(render, 15000);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) {
    render();
    fetchWeather();
  }
});
window.addEventListener('focus', render);
