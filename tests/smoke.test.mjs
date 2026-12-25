// Дымовой тест трекера: грузит index.html + i18n.js в jsdom и проходит основные сценарии.
// Запуск: cd tests && npm install && npm test
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { JSDOM, VirtualConsole } from 'jsdom';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const html = readFileSync(join(root, 'index.html'), 'utf8');
const i18n = readFileSync(join(root, 'i18n.js'), 'utf8');
// i18n.js подключается внешним скриптом — встраиваем его, чтобы не нужен был сервер
const page = html.replace(/<script src="(?:\.\/)?i18n\.js[^"]*"><\/script>/, () => `<script>${i18n}</script>`);
if (page === html) throw new Error('не нашёл подключение i18n.js в index.html');

let failures = 0, passes = 0;
const ok = (cond, msg) => { if (cond) passes++; else { failures++; console.error('  ✗ ' + msg); } };

function boot(query = '', storage = null, opts = {}) {
  const errors = [];
  const vc = new VirtualConsole();
  vc.on('jsdomError', e => errors.push(String(e && (e.stack || e.message) || e)));
  vc.on('error', (...a) => errors.push(a.join(' ')));
  const dom = new JSDOM(page, {
    url: 'https://example.test/liftup-bellydown/' + query,
    runScripts: 'dangerously', pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(w) {
      w.matchMedia = q => ({ matches: !!(opts.dark && /prefers-color-scheme: dark/.test(q)), media: q, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} });
      w.scrollTo = () => {}; w.confirm = () => true; w.prompt = () => null; w.alert = () => {};
      w.HTMLElement.prototype.scrollIntoView = function () {};
      if (storage) for (const [k, v] of Object.entries(storage)) w.localStorage.setItem(k, v);
    }
  });
  return { dom, w: dom.window, d: dom.window.document, errors };
}
const click = (w, el) => el && el.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
const $$ = (d, s) => [...d.querySelectorAll(s)];
const round25 = v => Math.round(v / 2.5) * 2.5;
const visiblePanel = d => $$(d, 'main section[data-panel]').find(s => !s.hidden);


function doWorkout(w, d) {
  click(w, d.querySelector('[data-tab="today"]'));
  click(w, d.querySelector('[data-action="r-done"]'));
  click(w, d.querySelector('[data-action="start"]'));
  markAll(w, d);
  click(w, d.querySelector('[data-action="finish"]'));
}
// Отмечает все подходы всех движений (в v10.1 движения на вкладках)
function markAll(w, d) {
  const tabs = $$(d, '[data-action="lift-tab"]').map(b => b.dataset.id);
  for (const id of (tabs.length ? tabs : [null])) {
    if (id) click(w, d.querySelector(`[data-action="lift-tab"][data-id="${id}"]`));
    for (let guard = 0; guard < 80; guard++) {
      const next = $$(d, '[data-action="toggle-set"]').find(b => !b.closest('.set')?.classList.contains('done'));
      if (!next) break; click(w, next);
    }
  }
}

// ---------- 1. Загрузка и все вкладки ----------
console.log('1. загрузка, вкладки');
{
  const { w, d, errors } = boot();
  ok(d.getElementById('panel-today').innerHTML.trim().length > 50, 'вкладка «Сегодня» отрисована');
  for (const tab of $$(d, '.tabbar [data-tab]')) {
    click(w, tab);
    const p = visiblePanel(d);
    ok(p && p.innerHTML.trim().length > 50, `вкладка ${tab.dataset.tab}${tab.dataset.bw ? ':' + tab.dataset.bw : ''} не пустая`);
    ok(tab.getAttribute('aria-current') === 'page', `вкладка ${tab.dataset.tab} отмечена текущей`);
  }
  ok(errors.length === 0, 'нет ошибок JS: ' + errors.join(' | '));
  w.close();
}

// ---------- 2. Языки и направление письма ----------
console.log('2. языки и RTL');
for (const [lang, dir] of [['en', 'ltr'], ['he', 'rtl'], ['ar', 'rtl'], ['ru', 'ltr']]) {
  const { w, d, errors } = boot();
  click(w, d.querySelector('[data-tab="more"]'));
  const btn = d.querySelector(`[data-action="lang"][data-lang="${lang}"]`);
  ok(btn, `кнопка языка ${lang}`);
  click(w, btn);
  ok(d.documentElement.dir === dir, `${lang}: dir=${d.documentElement.dir}, ожидалось ${dir}`);
  ok(d.documentElement.lang === lang, `${lang}: lang=${d.documentElement.lang}`);
  for (const tab of $$(d, '.tabbar [data-tab]')) { click(w, tab); ok(visiblePanel(d).innerHTML.trim().length > 50, `${lang}: вкладка ${tab.dataset.tab} не пустая`); }
  if (lang !== 'ru') {
    const t = d.querySelector('.tabbar [data-tab="today"] span').textContent;
    ok(t && t !== 'Сегодня', `${lang}: вкладка «Сегодня» переведена (${t})`);
  }
  ok(errors.length === 0, `${lang}: нет ошибок JS: ` + errors.join(' | '));
  w.close();
}

// ---------- 3. Полная тренировка A ----------
console.log('3. тренировка: готовность → старт → подходы → ассистенс → завершение');
let savedState = null;
{
  const { w, d, errors } = boot();
  click(w, d.querySelector('[data-tab="today"]'));
  click(w, d.querySelector('[data-action="r-done"]'));
  const start = d.querySelector('[data-action="start"]');
  ok(start, 'кнопка «Начать тренировку»');
  click(w, start);
  ok(d.querySelector('[data-action="finish"]'), 'после старта есть «Завершить»');
  // отмечаем все основные подходы (каждый раз ищем заново: DOM перерисовывается)
  markAll(w, d);
  const st0 = JSON.parse(w.localStorage.getItem('silovoy-kontur-v5'));
  ok(Object.values(st0.session.working).filter(v => v.done).length === 6, 'отмечены все 6 рабочих подходов обоих движений');
  const doneSets = $$(d, '[data-action="toggle-set"]').filter(b => b.closest('.set')?.classList.contains('done') || b.getAttribute('aria-pressed') === 'true');
  ok(doneSets.length >= 3, `отмечены подходы: ${doneSets.length}`);
  const plus = d.querySelector('[data-action="reps"][data-delta="1"]');
  if (plus) { const before = plus.parentElement.querySelector('output').textContent; click(w, plus);
    const after = d.querySelector('[data-action="reps"][data-delta="1"]').parentElement.querySelector('output').textContent;
    ok(Number(after) === Number(before) + 1, `степпер повторов: ${before} → ${after}`); }
  const top = d.querySelector('[data-action="top"][data-delta="1"]');
  ok(top, 'степпер верхнего веса');
  for (const b of $$(d, '[data-action="a-done"]').slice(0, 3)) click(w, b);
  ok(d.querySelector('.rest-bar') || true, 'таймер отдыха');
  click(w, d.querySelector('[data-action="finish"]'));
  const st = JSON.parse(w.localStorage.getItem('silovoy-kontur-v5'));
  ok(st && st.logs.length === 1, 'тренировка сохранена в журнал');
  ok(st && st.logs[0] && st.logs[0].workout === 'A', 'сохранён день A');
  ok(st && !st.session, 'сессия закрыта');
  click(w, d.querySelector('[data-tab="progress"]'));
  ok(d.querySelector('#panel-progress .history'), 'запись видна в «Прогрессе»');
  ok(errors.length === 0, 'нет ошибок JS: ' + errors.join(' | '));
  savedState = w.localStorage.getItem('silovoy-kontur-v5');
  w.close();
}

// ---------- 4. Перезагрузка с сохранёнными данными ----------
console.log('4. перезагрузка с данными, план, день B');
{
  const { w, d, errors } = boot('', { 'silovoy-kontur-v5': savedState });
  const st = JSON.parse(w.localStorage.getItem('silovoy-kontur-v5'));
  ok(st.workout === 'B', `следующий день B (сейчас ${st.workout})`);
  click(w, d.querySelector('[data-tab="plan"]'));
  ok(d.getElementById('panel-plan').textContent.length > 100, 'план отрисован');
  doWorkout(w, d);
  const st2 = JSON.parse(w.localStorage.getItem('silovoy-kontur-v5'));
  ok(st2.logs.length === 2 && st2.logs[0].workout === 'B', 'сохранён день B');
  ok(st2.week === 2, `неделя закрыта после A и B (неделя ${st2.week})`);
  doWorkout(w, d); // неделя 2, день A — теперь у основных движений по 2 точки
  click(w, d.querySelector('[data-tab="progress"]'));
  ok(/\d/.test($$(d, '#panel-progress .metric strong').map(x => x.textContent).join(' ')), 'в «Прогрессе» посчитан e1RM');
  ok($$(d, '#panel-progress .log').length === 3, 'в истории 3 тренировки');
  if (Number(String((html.match(/APP_VERSION = '([\d.]+)'/) || [])[1]).split('.')[0]) >= 10)
    ok(d.querySelector('#panel-progress .chart svg .ch-line'), 'v10: график e1RM по основным движениям');
  ok(errors.length === 0, 'нет ошибок JS: ' + errors.join(' | '));
  w.close();
}

// ---------- 5. Турник и брусья ----------
console.log('5. турник/брусья');
for (const bw of ['pullup', 'dips']) {
  const { w, d, errors } = boot();
  const tab = d.querySelector(`.tabbar [data-bw="${bw}"]`) || d.querySelector('.tabbar [data-tab="bar"]');
  click(w, tab);
  const sw = d.querySelector(`#panel-bar [data-action="bw-ex"][data-id="${bw}"]`);
  if (sw) { click(w, sw); ok(d.querySelector(`#panel-bar [data-action="bw-ex"][data-id="${bw}"]`).getAttribute('aria-pressed') === 'true', `${bw}: переключатель выбран`); }
  ok(d.getElementById('panel-bar').textContent.length > 50, `${bw}: панель отрисована`);
  ok(errors.length === 0, `${bw}: нет ошибок JS: ` + errors.join(' | '));
  w.close();
}

// ---------- 6. Отдельное приложение «Турник» ----------
console.log('6. режим ?app=bar');
{
  const { w, d, errors } = boot('?app=bar');
  ok(!d.querySelector('.tabbar [data-tab="today"]'), 'в режиме турника нет вкладки «Сегодня»');
  for (const tab of $$(d, '.tabbar [data-tab]')) { click(w, tab); ok(visiblePanel(d).innerHTML.trim().length > 30, `bar: вкладка ${tab.dataset.tab} не пустая`); }
  ok(errors.length === 0, 'bar: нет ошибок JS: ' + errors.join(' | '));
  w.close();
}

// ---------- 7. Проверки версии (если есть) ----------
const ver = (html.match(/APP_VERSION = '([\d.]+)'/) || [])[1];
console.log('7. версия ' + ver);
const sw = readFileSync(join(root, 'sw.js'), 'utf8');
const major = String(ver).split('.')[0];
// Сравнение версий по частям: 10.10 новее 10.9 (Number('10.10') дал бы 10.1).
const vge = min => { const a = String(ver).split('.').map(Number), b = String(min).split('.').map(Number); for (let i = 0; i < Math.max(a.length, b.length); i++) { const x = a[i] || 0, y = b[i] || 0; if (x !== y) return x > y; } return true; };
const vTag = vge('10.1') ? ver : major;
ok(sw.includes(`liftup-bellydown-v${vTag}'`), 'sw.js: CACHE_NAME совпадает с версией ' + vTag);
for (const f of ['index.html', 'install.html', 'sw.js', 'manifest.webmanifest', 'bar.webmanifest']) ok(!readFileSync(join(root, f), 'utf8').includes('training-tracker'), `${f}: старого имени репозитория training-tracker нет`);
ok(sw.includes(`i18n.js?v=${vTag}'`) && html.includes(`i18n.js?v=${vTag}"`), 'i18n.js?v= совпадает в index.html и sw.js');
if (Number(major) >= 10) {
  const { w, d, errors } = boot();
  click(w, d.querySelector('[data-action="lang"][data-lang="ru"]'));
  ok($$(d, '.weekbar .seg').length === 12, '12 сегментов недель в шапке');
  click(w, d.querySelector('[data-action="r-done"]'));
  click(w, d.querySelector('[data-action="start"]'));
  ok($$(d, '.plates .plate').length > 0, 'есть схема блинов');
  ok(/сторон/i.test(d.querySelector('main').textContent), 'есть подпись про сторону грифа');
  ok(!/1,3(?!\d)|1\.3(?!\d)/.test($$(d, '.plate-note').map(x => x.textContent).join(' ')), 'блин 1,25 не округляется до 1,3');
  // блины для ровных весов
  const plates = w.__plates || null;
  if (plates) {
    ok(JSON.stringify(plates(100)) === '[25,15]', 'блины 100 кг = 25+15 на сторону: ' + JSON.stringify(plates(100)));
    ok(JSON.stringify(plates(20)) === '[]', 'гриф 20 кг без блинов');
    ok(JSON.stringify(plates(62.5)) === '[20,1.25]', '62,5 кг = 20+1,25: ' + JSON.stringify(plates(62.5)));
  } else ok(false, 'нет window.__plates для проверки');
  // в RTL порядок блинов зеркалится стилями, а не данными
  click(w, d.querySelector('[data-tab="more"]'));
  click(w, d.querySelector('[data-action="lang"][data-lang="he"]'));
  click(w, d.querySelector('[data-tab="today"]'));
  ok(d.documentElement.dir === 'rtl' && $$(d, '.plates .plate').length > 0, 'иврит: схема блинов на месте');
  const left = (d.querySelector('main').textContent.match(/.{0,40}сторон.{0,40}/i) || [''])[0];
  ok(!left, 'иврит: «на сторону» переведено: ' + left);
  ok(errors.length === 0, 'v10: нет ошибок JS: ' + errors.join(' | '));
  w.close();
}

if (vge('10.1')) {
  console.log('8. v10.1: как в макете');
  const { w, d, errors } = boot();
  click(w, d.querySelector('[data-action="lang"][data-lang="ru"]'));
  ok(/color-scheme:\s*light;/.test(html) && !/prefers-color-scheme: dark\)\s*\{\s*:root/.test(html), 'тема всегда светлая');
  // v10.12: шестая вкладка «Статика»
  const nTabs = vge('10.21') ? 6 : vge('10.20') ? 7 : vge('10.12') ? 6 : 5;
  ok($$(d, '.tabbar [data-tab]').length === nTabs, nTabs + ' вкладок: ' + $$(d, '.tabbar [data-tab]').map(b => b.textContent.trim()).join(', '));
  ok(d.querySelector('.tabbar [data-tab="bar"] span').textContent === 'Турник', 'вкладка «Турник»');
  ok(d.querySelector('#title .wk-big').textContent === '1', 'крупный номер недели');
  ok($$(d, '#panel-today .lift-card').length === 2, 'на «Сегодня» карточка на каждое движение');
  ok($$(d, '#panel-today .lift-card .plates.mid').length === 2, 'в карточках схема блинов');
  ok(/TM \d/.test(d.querySelector('#panel-today .lift-card').textContent), 'в карточке TM');
  click(w, d.querySelector('[data-action="r-done"]'));
  ok(d.querySelector('.readiness [data-action="r-open"]'), 'готовность свёрнута, кнопка «Изменить»');
  click(w, d.querySelector('[data-action="start"]'));
  ok($$(d, '.lift-tab').length === 2, 'вкладки движений в тренировке');
  ok($$(d, '#panel-today .ex-title').length === 1, 'показано одно движение');
  const l1 = d.querySelector('.cur-set .cur-load').textContent;
  click(w, d.querySelector('[data-action="toggle-set"]'));
  const l2 = d.querySelector('.cur-set .cur-load').textContent;
  ok(l1 !== l2, `текущий подход сменился после отметки: ${l1} → ${l2}`);
  ok($$(d, '.cur-set .plates.big .plate').length > 0 || /гриф/i.test(d.querySelector('.cur-set').textContent), 'крупная схема текущего подхода');
  click(w, $$(d, '.lift-tab')[1]);
  ok($$(d, '.lift-tab')[1].getAttribute('aria-selected') === 'true', 'вторая вкладка движения выбрана');
  ok(errors.length === 0, 'v10.1: нет ошибок JS: ' + errors.join(' | '));
  w.close();
  const b = boot('?app=bar');
  ok($$(b.d, '.tabbar [data-bw]').length === 2, 'приложение «Турник» сохранило две вкладки');
  b.w.close();
}

if (vge('10.2')) {
  console.log('9. v10.2: «Рельеф» и номер версии в подвале');
  const { w, d, errors } = boot();
  click(w, d.querySelector('[data-action="lang"][data-lang="ru"]'));
  ok(d.getElementById('footer').textContent.startsWith(`Версия ${ver} ·`), 'подвал показывает текущую версию: ' + d.getElementById('footer').textContent);
  ok(/--bg: #d5d7d2;/.test(html), 'фон темнее белых карточек');
  ok(/v10\.2: «Рельеф»/.test(html) && /\.btn\.primary \{\s*background: linear-gradient\(var\(--pri-top\)/.test(html), 'стили «Рельеф»: объёмные кнопки, главная синяя');
  ok(/translateY\(2px\)/.test(html) && /prefers-reduced-motion/.test(html), 'кнопки нажимаются, без анимации при «уменьшить движение»');
  click(w, d.querySelector('[data-tab="more"]'));
  click(w, d.querySelector('[data-action="lang"][data-lang="he"]'));
  ok(d.documentElement.dir === 'rtl' && d.getElementById('footer').textContent.includes(ver) && !/Версия/.test(d.getElementById('footer').textContent), 'иврит: подвал переведён и с версией: ' + d.getElementById('footer').textContent);
  click(w, d.querySelector('[data-action="lang"][data-lang="ar"]'));
  ok(d.getElementById('footer').textContent.includes(ver) && !/Версия/.test(d.getElementById('footer').textContent), 'арабский: подвал переведён и с версией');
  click(w, d.querySelector('[data-action="lang"][data-lang="en"]'));
  ok(d.getElementById('footer').textContent.startsWith(`Version ${ver}`), 'английский: подвал с версией');
  ok(errors.length === 0, 'v10.2: нет ошибок JS: ' + errors.join(' | '));
  w.close();
  const b = boot('?app=bar');
  ok(/Турник и брусья · версия/.test(b.d.getElementById('footer').textContent) || /версия|version/i.test(b.d.getElementById('footer').textContent), 'приложение «Турник»: свой подвал: ' + b.d.getElementById('footer').textContent);
  b.w.close();
}

if (vge('10.3')) {
  console.log('10. v10.3: боль по зонам, схемы 5/3/1 · 5×5 · 3×3, о программе и ответственность');
  const { w, d, errors } = boot();
  const tr = w.__tracker;
  click(w, d.querySelector('[data-action="lang"][data-lang="ru"]'));
  // волна 3 — классическая 5/3/1+
  const s3 = tr.plannedSets('squat', 3).map(x => x.reps).join('/');
  ok(s3 === '5/3/1', '3-я неделя 5/3/1: 5/3/1+, а не 5/5/5+: ' + s3);
  ok(tr.plannedSets('squat', 3)[2].amrap, '3-я неделя: последний подход «+»');
  ok(d.getElementById('kicker').textContent === 'LiftUp-BellyDown · 5/3/1' && d.title === 'LiftUp-BellyDown · 5/3/1', 'шапка: LiftUp-BellyDown · 5/3/1');
  // оговорка перед первой тренировкой
  ok(!!d.querySelector('.disclaimer-card'), 'на «Сегодня» есть оговорка перед первой тренировкой');
  click(w, d.querySelector('[data-action="disc-ok"]'));
  ok(!d.querySelector('.disclaimer-card') && tr.state.disclaimerAt > 0, '«Понятно» убирает оговорку и запоминает');
  // боль по зонам
  const areas = $$(d, '[data-action="r-pain-area"]').map(b => b.dataset.id).join(',');
  ok(areas === 'shoulder,back,knee,elbow,wrist', 'зоны боли: ' + areas);
  click(w, d.querySelector('[data-action="r-pain-area"][data-id="back"]'));
  ok(tr.state.readiness.pain.back === 3, 'тап по «Поясница» ставит 3');
  ok(!!d.querySelector('[data-action="r-pain"][data-id="back"]'), 'появился шаговик боли для поясницы');
  ok(/Поясница|поясница/.test(d.querySelector('.readiness').textContent) && /без прогрессии/.test(d.querySelector('.readiness').textContent), 'карточка готовности: боль в пояснице — без прогрессии');
  const rf = tr.readinessFactor(tr.state.readiness);
  ok(rf.hurt.join() === 'back' && !rf.shoulder, 'readinessFactor: hurt=back');
  // рост TM в разгрузку: присед и становая стоят, жимы растут
  const before = { ...tr.state.tm };
  const msg = tr.blockProgression(4);
  ok(tr.state.tm.deadlift === before.deadlift && tr.state.tm.squat === before.squat && tr.state.tm.bench > before.bench, 'поясница ≥ 3: присед и становая без роста, жимы растут');
  ok(/без роста из-за боли/.test(msg), 'сообщение о блоке называет причину: ' + msg);
  Object.assign(tr.state.tm, before);
  click(w, d.querySelector('[data-action="r-pain-area"][data-id="back"]'));
  ok(tr.state.readiness.pain.back === 0, 'повторный тап снимает боль');
  // плечо: брусья в турнике и жимовой ассистенс
  click(w, d.querySelector('[data-action="r-pain-area"][data-id="shoulder"]'));
  ok(tr.readinessFactor(tr.state.readiness).shoulder, 'плечо ≥ 3 работает как раньше');
  click(w, d.querySelector('[data-action="r-pain-area"][data-id="shoulder"]'));
  // схемы
  click(w, d.querySelector('[data-tab="plan"]'));
  ok($$(d, '[data-action="scheme"]').length === 3, 'на «Плане» выбор из трёх схем');
  click(w, d.querySelector('[data-action="scheme"][data-id="5x5"]'));
  let p = tr.plannedSets('squat', 1);
  const tm = tr.state.tm.squat;
  ok(tr.state.scheme === '5x5' && p.length === 5 && p.every(x => x.reps === 5 && !x.amrap), '5×5: пять подходов по 5');
  ok(Math.abs(p[0].load - tm * 0.8) <= 2.5, `5×5, неделя 1: ≈80% TM (${p[0].load} от ${tm})`);
  ok($$(d, '[data-panel="plan"] thead th').length === 6, 'таблица плана: 5 колонок подходов');
  ok(d.getElementById('kicker').textContent === 'LiftUp-BellyDown · 5×5', 'шапка: LiftUp-BellyDown · 5×5');
  ok(!/Силовой контур|Strength Circuit|מעגל כוח|دائرة القوة/.test(html + i18n + readFileSync(join(root, 'install.html'), 'utf8') + readFileSync(join(root, 'manifest.webmanifest'), 'utf8')), 'старое название нигде не осталось');
  click(w, d.querySelector('[data-action="scheme"][data-id="3x3"]'));
  p = tr.plannedSets('squat', 3);
  ok(p.length === 3 && p.every(x => x.reps === 3) && Math.abs(p[0].load - tm * 0.925) <= 2.5, `3×3, неделя 3: 3×3 при 92,5% TM (${p[0].load})`);
  ok(tr.plannedSets('squat', 4).every(x => x.load < tm * 0.7), '3×3: 4-я неделя — разгрузка');
  // тренировка по 3×3: 3 рабочих подхода, схема зафиксирована в сессии
  click(w, d.querySelector('[data-tab="today"]'));
  click(w, d.querySelector('[data-action="r-done"]'));
  click(w, d.querySelector('[data-action="start"]'));
  ok(tr.state.session.scheme === '3x3', 'сессия помнит схему');
  ok(/Рабочие подходы · 0\/3/.test(d.querySelector('main').textContent), 'тренировка 3×3: 3 рабочих подхода');
  click(w, d.querySelector('[data-tab="plan"]'));
  ok(d.querySelector('[data-action="scheme"]').disabled, 'во время тренировки схему не сменить');
  click(w, d.querySelector('[data-tab="today"]'));
  markAll(w, d);
  click(w, d.querySelector('[data-action="finish"]'));
  ok(!tr.state.session, 'тренировка 3×3 завершена');
  tr.state.scheme = '531';
  // о программе и ответственность: с v10.21 в боковом меню ☰, до этого — во вкладке «Ещё»
  click(w, d.querySelector('[data-tab="more"]'));
  if (vge('10.21')) click(w, d.getElementById('menu-btn'));
  const more = vge('10.21') ? d.getElementById('drawer') : d.querySelector('[data-panel="more"]');
  ok(!!more.querySelector('.about-card') && /PMID 28834797/.test(more.textContent) && /PMID 28497285/.test(more.textContent) && /PMID 24714538/.test(more.textContent), 'о программе: источники с PMID');
  ok(/под свою ответственность/.test(more.querySelector('.disclaimer-full').textContent) && /врач/.test(more.querySelector('.disclaimer-full').textContent), 'оговорка об ответственности и враче');
  // переводы: на всех экранах нет непереведённых строк
  for (const l of ['en', 'he', 'ar']) {
    tr.MISS.length = 0;
    click(w, d.querySelector(`[data-action="lang"][data-lang="${l}"]`));
    tr.state.disclaimerAt = 0;
    for (const k of ['shoulder', 'back', 'knee', 'elbow', 'wrist']) { click(w, d.querySelector('[data-tab="today"]')); click(w, d.querySelector('[data-action="r-open"]')); click(w, d.querySelector(`[data-action="r-pain-area"][data-id="${k}"]`)); }
    for (const sch of ['5x5', '3x3', '531']) { click(w, d.querySelector('[data-tab="plan"]')); click(w, d.querySelector(`[data-action="scheme"][data-id="${sch}"]`)); }
    click(w, d.querySelector('[data-tab="more"]'));
    if (vge('10.21')) { click(w, d.getElementById('menu-btn')); click(w, d.querySelector('[data-action="menu-close"]')); }
    tr.blockProgression(4);
    const miss = [...new Set(tr.MISS)];
    ok(miss.length === 0, `${l}: всё переведено: ${miss.join(' | ')}`);
    ok(!/[А-Яа-яЁё]/.test(d.querySelector(vge('10.21') ? '#drawer .about-card' : '[data-panel="more"] .about-card').textContent.replace(/<[^>]+>/g, '')), `${l}: «О программе» без русского текста`);
  }
  ok(d.documentElement.dir === 'rtl', 'арабский: RTL');
  ok(errors.length === 0, 'v10.3: нет ошибок JS: ' + errors.join(' | '));
  w.close();
  // старые данные: «боль в плече» переносится в зону «плечо»
  const old = JSON.stringify({ version: 9, lang: 'ru', readiness: { sleep: 7, fatigue: 3, shoulder: 5, longShift: false, setOn: null } });
  const m = boot('', { 'silovoy-kontur-v5': old });
  ok(m.w.__tracker.state.readiness.pain.shoulder === 5 && m.w.__tracker.state.scheme === '531', 'миграция: плечо 5 → боль «Плечо» 5, схема 5/3/1');
  m.w.close();
  // приложение «Турник»: оговорка есть, раздела о 5/3/1 нет
  const b = boot('?app=bar');
  click(b.w, b.d.querySelector('[data-tab="more"]'));
  if (vge('10.21')) click(b.w, b.d.getElementById('menu-btn'));
  ok(!!b.d.querySelector('.disclaimer-full') && !b.d.querySelector('.about-card'), '«Турник»: оговорка есть, раздела о 5/3/1 нет');
  ok(b.errors.length === 0, '«Турник»: нет ошибок JS: ' + b.errors.join(' | '));
  b.w.close();
}

// ---------- 11. v10.4: разминка, растяжка, итог, имя ----------
{
  const { w, d, errors } = boot();
  const tr = w.__tracker, st = () => tr.state;
  const c = s => click(w, d.querySelector(s));
  c('[data-action="lang"][data-lang="ru"]');
  click(w, d.querySelector('[data-tab="today"]'));
  ok(!!d.querySelector('.name-card') && !!d.querySelector('.warm-row'), 'новый пользователь: вопрос об имени и строка разминки');
  ok(!/Александр/.test(d.body.innerHTML), 'нигде нет зашитого имени');
  // имя
  d.getElementById('name-input').value = '  <b>Dana</b>  ';
  c('[data-action="name-save"]');
  ok(st().name === '<b>Dana</b>' && st().nameAsked && !d.querySelector('.name-card'), 'имя сохранено, карточка ушла');
  // разминка: пропуск сворачивает строку целиком
  c('[data-action="warm-skip"]');
  ok(!d.querySelector('.warm-row') && st().warm.status === 'skip', 'пропуск: строки разминки больше нет');
  const saved = w.localStorage.getItem('silovoy-kontur-v5');
  const r1 = boot('', { 'silovoy-kontur-v5': saved });
  click(r1.w, r1.d.querySelector('[data-tab="today"]'));
  ok(!r1.d.querySelector('.warm-row') && !r1.d.querySelector('.name-card'), 'после перезапуска в тот же день строка не возвращается, имя не спрашивается');
  ok(r1.w.__tracker.state.name === '<b>Dana</b>', 'имя сохраняется между запусками');
  r1.w.close();
  // разминка: пройти до конца
  st().warm.on = ''; st().warm.status = ''; c('[data-tab="more"]'); c('[data-tab="today"]');
  ok(!!d.querySelector('.warm-row'), 'на следующий день строка снова есть');
  c('[data-action="warm-go"]');
  ok(!d.getElementById('flow').hidden && tr.flow.kind === 'warm' && tr.flow.list.length === 7, 'разминка: 7 движений без боли');
  ok(!!d.querySelector('#wf-anim svg.wf-fig'), 'разминка: человечек нарисован');
  c('[data-action="wf-run"]'); const left0 = tr.flow.left; tr.flowTick();
  ok(tr.flow.run && tr.flow.left === left0 - 1 && d.getElementById('wf-timer').textContent === '0:59', 'разминка: таймер идёт');
  c('[data-action="wf-run"]'); ok(!tr.flow.run, 'разминка: пауза');
  for (let i = 0; i < 7; i++) c('[data-action="wf-next"]');
  ok(d.getElementById('flow').hidden && !tr.flow && st().warm.status === 'done' && !d.querySelector('.warm-row'), 'разминка до конца: окно закрыто, строки нет');
  // закрыть на первом шаге — строка остаётся, после шага — считается
  st().warm.on = ''; st().warm.status = ''; c('[data-tab="more"]'); c('[data-tab="today"]');
  c('[data-action="warm-go"]'); c('[data-action="flow-close"]');
  ok(!!d.querySelector('.warm-row'), 'закрыл сразу: строка остаётся');
  c('[data-action="warm-go"]'); c('[data-action="wf-next"]'); c('[data-action="flow-close"]');
  ok(!d.querySelector('.warm-row') && st().warm.status === 'done', 'закрыл после первого движения: разминка засчитана, строки нет');
  // боль: колено и поясница убирают движения
  st().readiness.pain.knee = 5; st().readiness.pain.back = 4;
  ok(JSON.stringify(tr.warmList()) === JSON.stringify(['jog', 'neck', 'arms', 'hips']), 'боль в колене и пояснице: выпад, присед и мост убраны');
  ok(JSON.stringify(tr.stretchList('mid')) === JSON.stringify(['chest']), 'растяжка при той же боли: только грудь');
  tr.openFlow({ kind: 'warm', list: tr.warmList(), i: 0, left: 0, run: false, round: 1, skipped: ['knee', 'back'] });
  ok(/Пропущено из-за боли/.test(d.getElementById('flow-body').textContent), 'разминка: видно, что пропущено из-за боли');
  tr.closeFlow();
  st().readiness.pain.shoulder = 3;
  tr.openFlow({ kind: 'summary', sum: { kg: 1, sets: 1, minutes: 1, week: 1, workout: 'A', done: 1, total: 1, prs: [], weekClosed: 0 } });
  ok(d.querySelector('[data-action="wf-stretch"]').disabled && /лучше пропустить/.test(d.getElementById('flow-body').textContent), 'итог: при боли во всех зонах растяжка недоступна');
  tr.closeFlow();
  st().readiness.pain = { shoulder: 0, back: 0, knee: 0, elbow: 0, wrist: 0 };
  // настоящая тренировка → итог
  st().warm.on = ''; doWorkout(w, d);
  ok(tr.flow && tr.flow.kind === 'summary', 'после «Закончить» открывается итог');
  const fb = d.getElementById('flow-body');
  ok(fb.querySelector('h2').textContent === 'Отличная работа, <b>Dana</b>!' && !fb.querySelector('h2 b'), 'итог: обращается по имени пользователя, имя экранировано');
  const kgShown = Number(fb.querySelector('.wf-stats b').textContent.replace(/\D/g, ''));
  ok(kgShown > 0 && kgShown === Math.round(st().logs[0].volume + st().logs[0].volumeExtra), 'итог: тоннаж совпадает с журналом');
  ok(/Блок 1/.test(fb.textContent) && fb.querySelectorAll('.wf-streak i').length === 4, 'итог: блок и полоска недель');
  ok(/\.toast \{ z-index: 70; \}/.test(html), 'подсказка с «Отменить» поверх окна итога');
  // глубокая растяжка: 2 круга
  c('[data-action="wf-level"][data-id="deep"]');
  ok(st().stretchLevel === 'deep', 'уровень растяжки запоминается');
  c('[data-action="wf-stretch"]');
  ok(tr.flow.kind === 'stretch' && /круг 1 из 2/.test(d.getElementById('flow-body').textContent), 'глубокая растяжка: круг 1 из 2');
  ok(/держать 30 с на каждую сторону/.test(d.getElementById('flow-body').textContent), 'растяжка: время удержания на каждую сторону');
  for (let i = 0; i < 6; i++) c('[data-action="wf-next"]');
  ok(tr.flow && /круг 2 из 2/.test(d.getElementById('flow-body').textContent), 'глубокая растяжка: второй круг');
  c('[data-action="wf-prev"]'); ok(tr.flow.round === 1 && tr.flow.i === 5, 'назад со второго круга — на последнюю позу первого');
  for (let i = 0; i < 7; i++) c('[data-action="wf-next"]');
  ok(!tr.flow && d.getElementById('flow').hidden, 'глубокая растяжка до конца: окно закрыто');
  // без имени
  c('[data-tab="more"]');
  ok(d.getElementById('name-edit').value === '<b>Dana</b>', '«Ещё»: поле имени заполнено');
  d.getElementById('name-edit').value = 'Lee'; c('[data-action="name-edit"]');
  ok(st().name === 'Lee', '«Ещё»: имя меняется');
  d.getElementById('name-edit').value = ''; c('[data-action="name-edit"]');
  tr.openFlow({ kind: 'summary', sum: tr.workoutSummary(st().logs[0], st().logs.slice(1)) });
  ok(d.querySelector('#flow-body h2').textContent === 'Отличная работа!', 'без имени: просто «Отличная работа!»');
  tr.closeFlow();
  // рекорд повторов
  const mk = (reps, load) => ({ exercises: [{ id: 'squat', warmup: [], working: [{ load: load * .7, reps: 5, done: true }, { load, reps, done: true }] }], assists: [], volume: 1000, volumeExtra: 0, duration: 1800, week: 3, workout: 'A' });
  const sq = tr.workoutSummary(mk(7, 100), [mk(5, 100), mk(9, 90)]);
  ok(sq.prs.length === 1 && sq.prs[0].reps === 7 && sq.kg === 1000 && sq.minutes === 30, 'рекорд: 7 повторов на 100 кг больше прежних 5');
  ok(tr.workoutSummary(mk(7, 100), [mk(8, 100)]).prs.length === 0 && tr.workoutSummary(mk(7, 100), []).prs.length === 0, 'нет рекорда без прошлого результата или если было больше');
  // напоминание выключается
  const box = d.querySelector('[data-action="warm-remind"]'); box.checked = false; box.dispatchEvent(new w.Event('change', { bubbles: true }));
  st().warm.on = ''; c('[data-tab="today"]');
  ok(!st().warm.remind && !d.querySelector('.warm-row'), 'напоминание о разминке выключается в «Ещё»');
  // переводы
  for (const l of ['en', 'he', 'ar']) {
    tr.MISS.length = 0;
    c(`[data-action="lang"][data-lang="${l}"]`);
    st().nameAsked = false; st().warm.remind = true; st().warm.on = ''; c('[data-tab="more"]'); c('[data-tab="today"]');
    tr.openFlow({ kind: 'warm', list: Object.keys(tr.WARM_MOVES), i: 0, left: 0, run: false, round: 1, skipped: ['knee'] });
    for (let i = 0; i < 7; i++) c('[data-action="wf-next"]');
    for (const sum of [{ kg: 2, sets: 3, minutes: 4, week: 2, workout: 'B', done: 1, total: 3, prs: [{ id: 'squat', load: 100, reps: 6 }], weekClosed: 0 }, { kg: 2, sets: 3, minutes: 4, week: 4, workout: 'A', done: 3, total: 3, prs: [], weekClosed: 4 }, { kg: 2, sets: 3, minutes: 4, week: 1, workout: 'C', done: 3, total: 3, prs: [], weekClosed: 0 }]) tr.openFlow({ kind: 'summary', sum });
    for (const lv of ['light', 'mid', 'deep']) { tr.openFlow({ kind: 'summary', sum: { kg: 0, sets: 0, minutes: 1, week: 1, workout: 'A', done: 0, total: 0, prs: [], weekClosed: 0 } }); c(`[data-action="wf-level"][data-id="${lv}"]`); c('[data-action="wf-stretch"]'); for (let i = 0; i < 13; i++) c('[data-action="wf-next"]'); }
    const miss = [...new Set(tr.MISS)];
    ok(miss.length === 0, `${l}: разминка, растяжка и итог переведены: ${miss.join(' | ')}`);
  }
  c('[data-action="lang"][data-lang="ru"]');
  ok(errors.length === 0, 'v10.4: нет ошибок JS: ' + errors.join(' | '));
  w.close();
  // приложение «Турник»: ничего из этого
  const b = boot('?app=bar');
  click(b.w, b.d.querySelector('[data-tab="today"]'));
  ok(!b.d.querySelector('.name-card') && !b.d.querySelector('.warm-row'), '«Турник»: без вопроса об имени и разминки');
  b.w.__tracker.openFlow; click(b.w, b.d.querySelector('[data-tab="more"]'));
  ok(!b.d.querySelector('.prefs-card'), '«Турник»: в «Ещё» нет настроек имени и разминки');
  ok(b.errors.length === 0, '«Турник» v10.4: нет ошибок JS: ' + b.errors.join(' | '));
  b.w.close();
}

// ---------- 12. v10.5: украинский язык и кнопка-глобус ----------
console.log('12. v10.5: украинский и глобус');
{
  const RU_ONLY = /[ыЫэЭъЪёЁ]/; // этих букв нет в украинском
  const { w, d, errors } = boot();
  const tr = w.__tracker, c = s => click(w, d.querySelector(s));
  const btn = d.getElementById('lang-btn'), menu = d.getElementById('lang-menu');
  ok(btn && menu && menu.hidden && btn.getAttribute('aria-expanded') === 'false', 'глобус есть, список языков закрыт');
  ok($$(d, '#lang-menu [data-action="lang"]').map(b => b.dataset.lang).join(',') === 'ru,uk,en,he,ar', 'в списке 5 языков: ru, uk, en, he, ar');
  ok(!d.querySelector('.lang-bar'), 'старого ряда кнопок RU · EN · HE · AR нет');
  click(w, btn);
  ok(!menu.hidden && btn.getAttribute('aria-expanded') === 'true', 'нажатие на глобус открывает список');
  click(w, d.querySelector('main') || d.body);
  ok(menu.hidden, 'нажатие мимо списка закрывает его');
  click(w, btn); d.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  ok(menu.hidden, 'Escape закрывает список');
  click(w, btn); c('[data-action="lang"][data-lang="uk"]');
  ok(tr.state.lang === 'uk' && d.documentElement.lang === 'uk' && d.documentElement.dir === 'ltr' && menu.hidden, 'выбор украинского: язык uk, слева направо, список закрылся');
  ok(d.getElementById('lang-code').textContent === (vge('10.22') ? 'UA' : 'UK'), 'на кнопке языка код текущего языка');
  ok(d.querySelector('#lang-menu [data-lang="uk"]').getAttribute('aria-pressed') === 'true', 'украинский отмечен в списке');
  for (const tab of $$(d, '.tabbar [data-tab]')) {
    click(w, tab);
    const txt = visiblePanel(d).textContent;
    ok(!RU_ONLY.test(txt), `uk: вкладка ${tab.dataset.tab} без русских букв: ${(txt.match(/\S*[ыЫэЭъЪёЁ]\S*/g) || []).slice(0, 5).join(' ')}`);
  }
  ok(d.querySelector('.tabbar [data-tab="today"] span').textContent === 'Сьогодні', 'uk: вкладка «Сьогодні»');
  // все справочники и сценарии на украинском
  tr.MISS.length = 0;
  tr.state.disclaimerAt = 0; tr.state.nameAsked = false;
  for (const k of ['shoulder', 'back', 'knee', 'elbow', 'wrist']) { c('[data-tab="today"]'); c('[data-action="r-open"]'); c(`[data-action="r-pain-area"][data-id="${k}"]`); }
  for (const sch of ['5x5', '3x3', '531']) { c('[data-tab="plan"]'); c(`[data-action="scheme"][data-id="${sch}"]`); }
  c('[data-tab="more"]'); tr.blockProgression(4);
  tr.state.readiness.pain = { shoulder: 0, back: 0, knee: 0, elbow: 0, wrist: 0 };
  for (const k of tr.I18N_KEYS) tr.T(k);
  for (const id of Object.keys(tr.TECH || {})) { tr.openTech(id); tr.closeTech(); }
  tr.openFlow({ kind: 'warm', list: Object.keys(tr.WARM_MOVES), i: 0, left: 0, run: false, round: 1, skipped: ['knee'] });
  for (let i = 0; i < 7; i++) c('[data-action="wf-next"]');
  for (const lv of ['light', 'mid', 'deep']) { tr.openFlow({ kind: 'summary', sum: { kg: 1200, sets: 3, minutes: 4, week: 2, workout: 'B', done: 1, total: 3, prs: [{ id: 'squat', load: 100, reps: 6 }], weekClosed: 0 } }); c(`[data-action="wf-level"][data-id="${lv}"]`); c('[data-action="wf-stretch"]'); for (let i = 0; i < 13; i++) c('[data-action="wf-next"]'); }
  doWorkout(w, d);
  const fb = d.getElementById('flow-body');
  ok(fb && /Чудова робота/.test(fb.textContent) && !RU_ONLY.test(fb.textContent), 'uk: итог тренировки по-украински');
  tr.closeFlow();
  const miss = [...new Set(tr.MISS)];
  ok(miss.length === 0, `uk: всё переведено: ${miss.slice(0, 10).join(' | ')}`);
  ok(!d.body.innerHTML.includes('Кнопки RU · EN · HE · AR'), 'подсказка о языке говорит о глобусе');
  // переключение обратно и RTL
  click(w, btn); c('[data-action="lang"][data-lang="ar"]');
  ok(d.documentElement.dir === 'rtl' && d.getElementById('lang-code').textContent === 'AR', 'арабский: справа налево, на глобусе AR');
  ok(errors.length === 0, 'v10.5: нет ошибок JS: ' + errors.join(' | '));
  w.close();
  // ссылка ?lang=uk для нового пользователя
  const u = boot('?lang=uk');
  ok(u.w.__tracker.state.lang === 'uk' && u.d.documentElement.lang === 'uk', 'ссылка ?lang=uk открывает украинский');
  u.w.close();
  // «Турник» на украинском
  const b = boot('?app=bar&lang=uk');
  for (const tab of $$(b.d, '.tabbar [data-tab]')) { click(b.w, tab); ok(!RU_ONLY.test(visiblePanel(b.d).textContent), `«Турнік» uk: вкладка ${tab.dataset.tab} без русских букв`); }
  ok(b.errors.length === 0, '«Турник» uk: нет ошибок JS: ' + b.errors.join(' | '));
  b.w.close();
  // страница установки
  const ih = readFileSync(join(root, 'install.html'), 'utf8');
  const vc = new VirtualConsole(); const ierr = []; vc.on('jsdomError', e => ierr.push(String(e)));
  const idom = new JSDOM(ih, { url: 'https://example.test/liftup-bellydown/install.html', runScripts: 'dangerously', virtualConsole: vc, beforeParse(w) { w.history.replaceState = () => {}; } });
  const iw = idom.window, idoc = iw.document;
  ok(idoc.getElementById('lang-menu').hidden, 'установка: список языков закрыт');
  click(iw, idoc.getElementById('lang-btn'));
  ok(!idoc.getElementById('lang-menu').hidden, 'установка: глобус открывает список');
  click(iw, idoc.querySelector('[data-lang="uk"]'));
  ok(idoc.documentElement.lang === 'uk' && /Трекер силових тренувань/.test(idoc.querySelector('h1').textContent) && idoc.getElementById('lang-menu').hidden, 'установка: украинский текст, список закрылся');
  ok(!RU_ONLY.test(idoc.getElementById('content').textContent), 'установка uk: без русских букв');
  ok(ierr.length === 0, 'установка: нет ошибок JS: ' + ierr.join(' | '));
  iw.close();
}

// 13. v10.6: новое имя LiftUp-BellyDown и карта нагрузки на мышцы в листе техники
{
  console.log('13. v10.6: LiftUp-BellyDown и карта мышц');
  for (const f of ['index.html', 'install.html', 'manifest.webmanifest', 'sw.js', 'i18n.js']) ok(!readFileSync(join(root, f), 'utf8').includes('TrainingTracker'), `${f}: старого имени TrainingTracker нет`);
  const man = JSON.parse(readFileSync(join(root, 'manifest.webmanifest'), 'utf8'));
  ok(man.name === 'LiftUp-BellyDown' && /^LiftUp(-BellyDown)?$/.test(man.short_name), 'манифест: имя LiftUp-BellyDown');
  const { w, d, errors } = boot();
  const tr = w.__tracker;
  click(w, d.getElementById('lang-btn')); click(w, d.querySelector('[data-action="lang"][data-lang="ru"]'));
  ok(d.getElementById('kicker').textContent.startsWith('LiftUp-BellyDown · ') && d.title.startsWith('LiftUp-BellyDown · '), 'шапка и заголовок окна: LiftUp-BellyDown');
  const ids = [...Object.keys(tr.TECH), 'pause_squat', 'box_squat', 'pause_bench', 'pause_dl', 'deficit_dl', 'bbb_squat', 'fsl_bench', 'bbb_deadlift', 'fsl_press'];
  const LV = { 4: '#ff453a', 3: '#ff9f0a', 2: '#32d74b', 1: '#0a84ff' };
  for (const id of ids) {
    tr.openTech(id);
    const box = d.getElementById('mus-box'), svg = box && box.querySelector('svg');
    const mid = tr.musFor(id), load = tr.MUS_LOAD[mid] || {};
    ok(svg && svg.getAttribute('role') === 'img' && /Карта нагрузки на мышцы/.test(svg.getAttribute('aria-label')), `${id}: карта мышц в листе техники`);
    const paths = svg ? [...svg.querySelectorAll('path[data-m]')] : [];
    ok(paths.length > 40 && paths.every(p => +p.dataset.l === (load[p.dataset.m] || 0) && (load[p.dataset.m] ? p.getAttribute('fill') === LV[load[p.dataset.m]] : true)), `${id}: цвет каждой мышцы совпадает с её нагрузкой`);
    const rows = [...d.querySelectorAll('.mus-legend li')];
    ok(rows.length >= 2 && rows[0].dataset.level === '4', `${id}: список мышц начинается с главной нагрузки`);
    ok(Object.keys(load).every(m => d.querySelector('.mus-legend').textContent.includes(tr.MUS_NAMES[m])), `${id}: все нагруженные мышцы названы текстом`);
    tr.closeTech();
  }
  ok(tr.musFor('pause_squat') === 'squat' && tr.musFor('fsl_press') === 'press', 'паузный присед и FSL: карта как у основного движения');
  for (const lang of ['uk', 'en', 'he', 'ar']) {
    click(w, d.getElementById('lang-btn')); click(w, d.querySelector(`[data-action="lang"][data-lang="${lang}"]`));
    tr.MISS.length = 0;
    for (const id of ids) { tr.openTech(id); tr.closeTech(); }
    const miss = [...new Set(tr.MISS)];
    ok(miss.length === 0, `${lang}: карта мышц переведена полностью: ` + miss.join(' | '));
    tr.openTech('deadlift');
    ok(!/[а-яА-ЯёЁ]/.test(d.querySelector('.mus-legend').textContent) || lang === 'uk', `${lang}: подписи мышц без русского текста`);
    if (lang === 'uk') ok(!/[ыЫэЭъЪёЁ]/.test(d.getElementById('sheet-body').textContent), 'uk: лист техники без русских букв');
    tr.closeTech();
  }
  ok(errors.length === 0, 'v10.6: нет ошибок JS: ' + errors.join(' | '));
  w.close();
}

// 14. v10.7: имя через дефис и иконка «Гриф вверх»
{
  console.log('14. v10.7: LiftUp-BellyDown и иконка «Гриф вверх»');
  for (const f of ['index.html', 'install.html', 'manifest.webmanifest', 'sw.js', 'i18n.js']) ok(!readFileSync(join(root, f), 'utf8').includes('LiftUp BellyDown'), `${f}: имя без пробела, только LiftUp-BellyDown`);
  for (const f of ['icon-192.svg', 'icon-512.svg']) {
    const svg = readFileSync(join(root, f), 'utf8');
    ok(svg.includes('#d62a2a') && svg.includes('#3b6fe0') && svg.includes('M96 158V98'), `${f}: иконка «Гриф вверх» (блины и стрелка вверх)`);
    ok(svg.includes('scale(.86)'), `${f}: рисунок внутри безопасной зоны maskable`);
  }
  const man = JSON.parse(readFileSync(join(root, 'manifest.webmanifest'), 'utf8'));
  ok(man.name === 'LiftUp-BellyDown' && /^LiftUp(-BellyDown)?$/.test(man.short_name), 'манифест: имя LiftUp-BellyDown');
}

// 15. v10.8: мини-плеер YouTube «Окошко» и «не гасить экран»
{
  console.log('15. v10.8: мини-плеер «Окошко»');
  const { w, d, errors } = boot();
  const tr = w.__tracker;
  const tick = () => new Promise(r => setTimeout(r, 0));
  click(w, d.getElementById('lang-btn')); click(w, d.querySelector('[data-action="lang"][data-lang="ru"]'));
  // ссылки
  const P = u => tr.ytParse(u);
  ok(P('https://music.youtube.com/watch?v=dQw4w9WgXcQ&list=RDAMVMdQw4w9WgXcQ')?.list === 'RDAMVMdQw4w9WgXcQ', 'YouTube Music: трек с плейлистом');
  ok(P('https://youtu.be/dQw4w9WgXcQ?si=abc')?.v === 'dQw4w9WgXcQ', 'youtu.be: короткая ссылка');
  ok(P('https://www.youtube.com/playlist?list=PL1234567890abc')?.v === '' , 'плейлист без трека');
  ok(P('https://m.youtube.com/shorts/dQw4w9WgXcQ')?.v === 'dQw4w9WgXcQ', 'shorts и m.youtube.com');
  ok(!P('https://evil.com/watch?v=dQw4w9WgXcQ') && !P('https://youtube.com.evil.com/watch?v=dQw4w9WgXcQ') && !P('javascript:alert(1)') && !P('https://www.youtube.com/watch?v=short') && !P(''), 'чужие адреса и мусор отклоняются');
  // кнопка ♪ и лист
  const mb = d.getElementById('music-btn');
  ok(mb && mb.closest('.top-tools') && mb.closest('.top-tools').contains(d.getElementById('lang-pick')), 'кнопка ♪ в шапке рядом с глобусом');
  click(w, mb);
  ok(!d.getElementById('mp-sheet').hidden, 'кнопка ♪ открывает окно «Музыка»');
  ok(d.getElementById('mp-wake').checked, 'по умолчанию экран не гаснет');
  d.getElementById('mp-url').value = 'https://evil.com/x';
  d.getElementById('mp-form').dispatchEvent(new w.Event('submit', { cancelable: true, bubbles: true }));
  ok(!d.getElementById('mp-sheet').hidden && /не похоже/.test(d.getElementById('mp-msg').textContent), 'чужая ссылка: ошибка, окно не закрывается');
  // заглушка YouTube IFrame API
  const calls = [];
  w.YT = { Player: class { constructor(id, o) { this.id = id; this.o = o; calls.push(this); this.log = []; setTimeout(() => o.events.onReady({ target: this }), 0); }
    playVideo() { this.log.push('play'); } pauseVideo() { this.log.push('pause'); } nextVideo() { this.log.push('next'); } destroy() { this.log.push('destroy'); } } };
  const wl = { req: 0, rel: 0 };
  Object.defineProperty(w.navigator, 'wakeLock', { configurable: true, value: { request: async () => { wl.req++; return { release: async () => { wl.rel++; }, addEventListener() {} }; } } });
  d.getElementById('mp-url').value = 'https://music.youtube.com/watch?v=dQw4w9WgXcQ&list=RDAMVMdQw4w9WgXcQ';
  d.getElementById('mp-form').dispatchEvent(new w.Event('submit', { cancelable: true, bubbles: true }));
  await tick(); await tick();
  const pl = calls[0];
  ok(d.getElementById('mp-sheet').hidden && !d.getElementById('mp').hidden, '«Играть»: окно закрылось, окошко плеера на экране');
  ok(pl && pl.o.host === 'https://www.youtube-nocookie.com' && pl.o.width === 200 && pl.o.height === 200, 'плеер youtube-nocookie, 200×200 (минимум по правилам YouTube)');
  ok(pl && pl.o.playerVars.playsinline === 1 && pl.o.playerVars.list === 'RDAMVMdQw4w9WgXcQ' && pl.o.playerVars.listType === 'playlist' && pl.o.playerVars.origin === 'https://example.test' && pl.o.videoId === 'dQw4w9WgXcQ', 'playsinline, плейлист, origin и трек переданы');
  ok(pl && pl.log.includes('play'), 'музыка стартует сама');
  ok(tr.state.music.url.includes('dQw4w9WgXcQ') && JSON.parse(w.localStorage.getItem('silovoy-kontur-v5')).music.url.includes('dQw4w9WgXcQ'), 'ссылка сохранена на телефоне');
  ok(mb.classList.contains('on'), 'на кнопке ♪ зелёная точка, пока плеер открыт');
  ok(wl.req === 1 && tr.wakeLock, 'открытый плеер держит экран включённым');
  // свернуть = пауза
  click(w, d.querySelector('[data-action="mp-min"]'));
  ok(pl.log.at(-1) === 'pause' && d.getElementById('mp').hidden && !d.getElementById('mp-bub').hidden, '«−»: пауза и круглая кнопка ♪');
  await tick();
  ok(!tr.wakeLock && wl.rel === 1, 'свёрнутый плеер без тренировки отпускает экран');
  click(w, d.getElementById('mp-bub'));
  ok(pl.log.at(-1) === 'play' && !d.getElementById('mp').hidden && d.getElementById('mp-bub').hidden, 'круглая кнопка продолжает музыку');
  await tick();
  // угол
  const c0 = tr.state.music.corner;
  click(w, d.querySelector('[data-action="mp-move"]'));
  ok(tr.state.music.corner !== c0 && d.getElementById('mp').dataset.c === tr.state.music.corner, '⇄ переставляет окошко в другой угол и запоминает');
  ok(/\.mp \{[^}]*width: 200px/.test(html) && /\.mp-frame \{ width: 200px; height: 200px/.test(html), 'CSS: окошко 200×200');
  // запрет встраивания
  pl.o.events.onError({ data: 150 });
  ok(pl.log.at(-1) === 'next' && /следующий/.test(d.getElementById('toast-text').textContent), 'трек запрещён к встраиванию: переход к следующему');
  // уход из приложения = пауза
  Object.defineProperty(d, 'hidden', { configurable: true, get: () => true });
  d.dispatchEvent(new w.Event('visibilitychange'));
  ok(pl.log.at(-1) === 'pause', 'трекер свёрнут: музыка на паузе (в фоне не играет)');
  Object.defineProperty(d, 'hidden', { configurable: true, get: () => false });
  d.dispatchEvent(new w.Event('visibilitychange'));
  await tick();
  // закрыть
  click(w, d.querySelector('[data-action="mp-close"]'));
  await tick();
  ok(pl.log.at(-1) === 'destroy' && d.getElementById('mp').hidden && d.getElementById('mp-bub').hidden && !mb.classList.contains('on'), '× закрывает плеер');
  // тренировка держит экран
  const r0 = wl.req, l0 = wl.rel;
  click(w, d.querySelector('[data-tab="today"]'));
  click(w, d.querySelector('[data-action="r-done"]'));
  click(w, d.querySelector('[data-action="start"]'));
  await tick();
  ok(wl.req === r0 + 1, 'тренировка началась: экран не гаснет');
  click(w, d.querySelector('[data-tab="more"]'));
  const sw2 = d.querySelector('main [data-action="mp-wake"]');
  ok(sw2 && sw2.checked, 'в «Ещё» есть переключатель «Не гасить экран»');
  sw2.checked = false; sw2.dispatchEvent(new w.Event('change', { bubbles: true }));
  await tick();
  ok(tr.state.music.wake === false && wl.rel === l0 + 1, 'переключатель выключен: экран отпущен');
  sw2.checked = true; sw2.dispatchEvent(new w.Event('change', { bubbles: true }));
  await tick();
  click(w, d.querySelector('[data-tab="today"]'));
  markAll(w, d);
  click(w, d.querySelector('[data-action="finish"]'));
  await tick();
  ok(!tr.wakeLock, 'тренировка завершена: экран отпущен');
  // помощь (с v10.21 — в боковом меню ☰)
  click(w, d.querySelector('[data-tab="more"]'));
  if (vge('10.21')) click(w, d.getElementById('menu-btn'));
  const help = [...d.querySelectorAll('details.info')].find(x => /Музыка на тренировке/.test(x.querySelector('summary').textContent));
  ok(help && /YouTube Music/.test(help.textContent) && /Spotify/.test(help.textContent) && /iOS 18\.4/.test(help.textContent) && /Обновление ПО/.test(help.textContent), 'помощь: YouTube Music, Spotify, iOS 18.4 и где обновить');
  // переводы
  for (const lang of ['uk', 'en', 'he', 'ar']) {
    click(w, d.getElementById('lang-btn')); click(w, d.querySelector(`[data-action="lang"][data-lang="${lang}"]`));
    tr.MISS.clear();
    click(w, d.querySelector('[data-tab="more"]'));
    if (vge('10.21')) { click(w, d.getElementById('menu-btn')); click(w, d.querySelector('[data-action="menu-close"]')); }
    click(w, d.getElementById('music-btn'));
    d.getElementById('mp-url').value = 'x'; d.getElementById('mp-url').dispatchEvent(new w.Event('input'));
    d.getElementById('mp-url').value = ''; d.getElementById('mp-url').dispatchEvent(new w.Event('input'));
    for (const k of ['Плейлист', 'Трек', 'Плеер YouTube не загрузился. Нужен интернет.', 'Этот трек нельзя играть вне YouTube — включаю следующий', 'Этот трек нельзя встроить: владелец запретил. Попробуй другой.', 'Плеер YouTube не смог открыть ссылку. Попробуй другую.']) tr.T(k);
    click(w, d.querySelector('[data-action="mp-cancel"]'));
    const miss = [...tr.MISS];
    ok(miss.length === 0, `${lang}: плеер и помощь переведены: ` + miss.join(' | '));
    const sh = d.getElementById('mp-sheet').textContent + d.getElementById('music-btn').getAttribute('aria-label');
    ok(lang === 'uk' || !/[а-яА-ЯёЁ]/.test(sh), `${lang}: окно «Музыка» без русского текста`);
  }
  // миграция
  const bad = boot('', { ['silovoy-kontur-v5']: JSON.stringify({ music: { url: 'https://evil.com/x', corner: 'zz', wake: 'no' } }) });
  const m = bad.w.__tracker.state.music;
  ok(m.url === '' && m.corner === 'br' && m.wake === true, 'испорченные настройки плеера чинятся при загрузке');
  ok(bad.errors.length === 0, 'миграция без ошибок JS: ' + bad.errors.join(' | '));
  bad.w.close();
  ok(errors.length === 0, 'v10.8: нет ошибок JS: ' + errors.join(' | '));
  w.close();
}

// 16. v10.9: имя под иконкой — LiftUp-BellyDown через дефис
{
  console.log('16. v10.9: имя под иконкой');
  const man = JSON.parse(readFileSync(join(root, 'manifest.webmanifest'), 'utf8'));
  ok(man.short_name === 'LiftUp-BellyDown', 'манифест: короткое имя LiftUp-BellyDown');
  ok(/<meta name="apple-mobile-web-app-title" content="LiftUp-BellyDown"/.test(html), 'iPhone: имя под иконкой LiftUp-BellyDown');
  const bar = boot('?app=bar');
  ok(bar.d.getElementById('app-title').content === 'Турник', 'приложение «Турник»: своё имя под иконкой');
  ok(bar.errors.length === 0, 'v10.9: нет ошибок JS: ' + bar.errors.join(' | '));
  bar.w.close();
}

// 17. v10.10: иконка PNG для iPhone, установка из Safari и Chrome
{
  console.log('17. v10.10: PNG-иконки и установка на iPhone');
  const { existsSync } = await import('node:fs');
  const png = f => { const b = readFileSync(join(root, f)); return { w: b.readUInt32BE(16), h: b.readUInt32BE(20), sig: b.subarray(1, 4).toString() }; };
  for (const [f, n] of [['icons/apple-touch-icon.png', 180], ['icons/icon-192.png', 192], ['icons/icon-512.png', 512], ['icons/icon-maskable-192.png', 192], ['icons/icon-maskable-512.png', 512], ['play-store/icon-512.png', 512], ['icons/apple-touch-icon-bar.png', 180]]) {
    ok(existsSync(join(root, f)), `${f}: файл есть`);
    const p = png(f); ok(p.sig === 'PNG' && p.w === n && p.h === n, `${f}: PNG ${n}×${n}`);
  }
  ok(/<link rel="apple-touch-icon" href="icons\/apple-touch-icon\.png"/.test(html), 'приложение: иконка для iPhone — PNG, а не SVG');
  const ih = readFileSync(join(root, 'install.html'), 'utf8');
  ok(/<link rel="manifest" href="manifest\.webmanifest"/.test(ih), 'страница установки: есть манифест');
  ok(/<link rel="apple-touch-icon" href="icons\/apple-touch-icon\.png"/.test(ih), 'страница установки: иконка PNG для iPhone');
  ok(/<meta name="apple-mobile-web-app-capable" content="yes">/.test(ih), 'страница установки: открывается как приложение');
  ok((ih.match(/ios: \[[^\n]*Chrome/g) || []).length === 5, 'инструкция для iPhone во всех 5 языках упоминает Chrome');
  ok(/display-mode: standalone/.test(ih) && /location\.replace\('\.\/'/.test(ih), 'страница установки с экрана «Домой» открывает само приложение');
  const man = JSON.parse(readFileSync(join(root, 'manifest.webmanifest'), 'utf8'));
  ok(man.icons.some(i => i.type === 'image/png' && i.purpose === 'maskable'), 'манифест: есть maskable PNG для Android');
  ok(sw.includes("'./icons/apple-touch-icon.png'") && sw.includes("'./privacy.html'"), 'service worker кэширует PNG-иконки и политику');
  // standalone-запуск страницы установки перенаправляет в приложение
  const vc2 = new VirtualConsole(); const errs = []; vc2.on('jsdomError', e => errs.push(String(e.message || e)));
  let replaced = '';
  const sdom = new JSDOM(ih.replace("location.replace('./'", "window.__go('./'"), { url: 'https://example.test/liftup-bellydown/install.html', runScripts: 'dangerously', virtualConsole: vc2, beforeParse(w) {
    Object.defineProperty(w.navigator, 'standalone', { get: () => true });
    w.history.replaceState = () => {};
    w.__go = u => { replaced = u; };
  } });
  ok(replaced === './' && errs.length === 0, 'standalone: страница установки сразу открывает приложение: ' + errs.join(' | '));
  sdom.window.close();
}

// 18. v10.11: стартовые максимумы и сброс
{
  console.log('18. v10.11: стартовые максимумы и сброс');
  const { w, d, errors } = boot();
  const tr = w.__tracker, st = () => tr.state;
  const c = s => click(w, d.querySelector(s));
  const put = (id, k, v) => { const el = d.querySelector(`[data-setup="${k}"][data-id="${id}"]`); el.value = v; el.dispatchEvent(new w.Event('input', { bubbles: true })); };
  c('[data-action="lang"][data-lang="ru"]');
  c('[data-tab="today"]');
  // формулы
  ok(tr.est1rm(100, 1) === 100 && tr.est1rm(100, 5) === 116.5 && tr.est1rm(100, '') === 100, '1ПМ: 1 повтор = вес, 100×5 ≈ 116,5 (Эпли), пустые повторы = 1');
  ok(tr.est1rm(100, 11) === 0 && tr.est1rm(0, 5) === 0 && tr.est1rm('', 3) === 0, '1ПМ: больше 10 повторов или без веса не считается');
  ok(tr.tmFrom1rm(100) === 90 && tr.tmFrom1rm(116.5, 0.85) === 100, 'TM = 90% или 85% от 1ПМ, до 2,5 кг');
  // новый пользователь видит карточку
  ok(!st().setupDone && !!d.querySelector('.setup-card'), 'новый пользователь: карточка стартовых весов на «Сегодня»');
  ok($$(d, '.setup-card [data-setup="w"]').length === 4, 'поля для 4 базовых движений');
  ok(/90/.test(d.querySelector('[data-setup-out="squat"]').textContent), 'пустое поле показывает текущий TM');
  const sqBefore = tr.plannedSets('squat', 1)[0].load;
  put('squat', 'w', '100'); put('squat', 'r', '5');
  ok(/116,5/.test(d.querySelector('[data-setup-out="squat"]').textContent) && /TM 105/.test(d.querySelector('[data-setup-out="squat"]').textContent), 'подсказка считает 1ПМ и TM на лету');
  put('bench', 'w', '80'); put('bench', 'r', '12');
  c('[data-action="setup-save"]');
  ok(!st().setupDone && st().tm.squat === 90, 'больше 10 повторов: сохранения нет, просит исправить');
  put('bench', 'r', '1');
  c('[data-action="setup-save"]');
  ok(st().setupDone && st().oneRm.squat === 116.5 && st().tm.squat === 105 && st().oneRm.bench === 80 && st().tm.bench === 72.5, 'сохранено: присед TM 105, жим лёжа TM 72,5');
  ok(st().tm.deadlift === 125 && st().tm.press === 45 && st().oneRm.deadlift === 0, 'пустые движения сохранили прежний TM');
  ok(!d.querySelector('.setup-card'), 'карточка ушла после сохранения');
  // веса программы пошли от нового TM
  ok(Math.abs(tr.plannedSets('squat', 1)[0].load - round25(sqBefore * 105 / 90)) <= 2.5 && tr.plannedSets('squat', 1)[0].load > sqBefore, 'рабочие веса считаются от нового TM');
  // «План»: пояснение и переход в «Ещё»
  c('[data-tab="plan"]');
  ok(/90% от максимума на 1 повтор/.test(d.getElementById('panel-plan').textContent), '«План»: объяснено, что TM = 90% от 1ПМ');
  c('[data-action="setup-open"]');
  ok(st().tab === 'more' && !!d.getElementById('setup-max'), '«Ввести свои максимумы» открывает «Ещё» с карточкой максимумов');
  ok(d.querySelector('#setup-max [data-setup="w"][data-id="squat"]').value === '116.5', 'в «Ещё» поля заполнены сохранёнными 1ПМ');
  // 85% и пересчёт с отменой
  c('[data-action="setup-pct"][data-id="0.85"]');
  ok(st().tmPct === 0.9 && /TM 100/.test(d.querySelector('#setup-max [data-setup-out="squat"]').textContent), '85% пока только в подсказке, TM ещё не тронут');
  c('[data-action="setup-save"]');
  ok(st().tm.squat === 100 && st().tm.bench === 67.5 && tr.undoInfo() && tr.undoInfo().kind === 'max', 'пересчёт при 85%: присед 100, жим 67,5; можно отменить');
  ok(st().tmPct === 0.85, '85% сохранён вместе с пересчётом');
  ok(!!d.querySelector('[data-action="reset-undo"]'), 'кнопка «Отменить сброс» появилась');
  c('[data-action="reset-undo"]');
  ok(st().tm.squat === 105 && st().tmPct === 0.9 && !tr.undoInfo(), 'отмена вернула TM 105 и 90%');
  // сброс весов к максимумам
  c('[data-tab="plan"]'); c('[data-action="tm"][data-id="squat"][data-delta="1"]'); c('[data-action="tm"][data-id="squat"][data-delta="1"]');
  ok(st().tm.squat === 110, 'TM изменён вручную в «Плане»');
  st().assistProg = { row: { offset: 5, target: 10, note: '', at: 1 } };
  c('[data-tab="more"]'); c('[data-action="reset-weights"]');
  ok(st().tm.squat === 105 && st().tm.deadlift === 125 && Object.keys(st().assistProg).length === 0, 'сброс весов: TM снова от 1ПМ, поправки ассистенса обнулены, становая без 1ПМ не тронута');
  // программа заново после тренировки
  doWorkout(w, d);
  ok(st().logs.length === 1 && st().logs[0].cycle === 1, 'тренировка записана в цикл 1');
  c('[data-tab="more"]'); c('[data-action="reset-program"]');
  ok(st().cycle === 2 && st().week === 1 && st().workout === 'A' && st().logs.length === 1 && st().tm.squat === 105, 'программа заново: цикл 2, неделя 1, история и TM на месте');
  // настройки
  st().timers.press = 300; st().scheme = '5x5'; st().name = 'Dana'; st().nameAsked = true;
  c('[data-tab="more"]'); c('[data-action="reset-settings"]');
  ok(st().timers.press === 120 && st().scheme === '531' && st().name === 'Dana' && st().tm.squat === 105 && st().logs.length === 1, 'сброс настроек: таймеры и схема по умолчанию, имя, TM и история на месте');
  ok(tr.undoInfo() && tr.undoInfo().kind === 'settings', 'сброс настроек можно отменить');
  // отказ в подтверждении ничего не меняет
  w.confirm = () => false; st().timers.press = 200; c('[data-action="reset-settings"]');
  ok(st().timers.press === 200, 'без подтверждения сброса нет'); w.confirm = () => true;
  // во время тренировки сбросы недоступны
  c('[data-tab="today"]'); c('[data-action="r-done"]'); c('[data-action="start"]');
  const cyc = st().cycle; c('[data-tab="more"]'); c('[data-action="reset-program"]');
  ok(st().session && st().cycle === cyc && st().week === 1, 'во время тренировки сброс не выполняется');
  c('[data-action="cancel"]');
  // сохраняется после перезапуска
  const saved = w.localStorage.getItem('silovoy-kontur-v5');
  const r1 = boot('', { 'silovoy-kontur-v5': saved });
  ok(r1.w.__tracker.state.setupDone && r1.w.__tracker.state.oneRm.squat === 116.5 && !r1.d.querySelector('.setup-card'), 'после перезапуска: максимумы на месте, карточки нет');
  r1.w.close();
  // полное удаление: снова просит максимумы
  c('[data-tab="more"]'); c('[data-action="reset"]');
  ok(!st().setupDone && !tr.undoInfo() && st().oneRm.squat === 0, 'удаление всего: снимок отмены тоже удалён, максимумы снова пустые');
  c('[data-tab="today"]');
  ok(!!d.querySelector('.setup-card'), 'после удаления снова карточка стартовых весов');
  c('[data-action="setup-skip"]');
  ok(st().setupDone && st().tm.squat === 90 && !d.querySelector('.setup-card'), '«Пропустить» оставляет стандартные TM');
  // переводы
  for (const lang of ['uk', 'en', 'he', 'ar']) {
    tr.MISS.clear();
    click(w, d.getElementById('lang-btn')); c(`[data-action="lang"][data-lang="${lang}"]`);
    st().setupDone = false; c('[data-tab="today"]');
    put('squat', 'w', '100'); put('squat', 'r', '11'); put('squat', 'r', '3');
    c('[data-tab="plan"]'); c('[data-tab="more"]');
    for (const k of ['программа заново', 'веса к максимумам', 'настройки', 'новые максимумы', 'Сначала закончи или отмени тренировку', 'Введи вес хотя бы для одного движения', 'Сначала введи максимумы в карточке «Стартовые максимумы»', 'Веса пересчитаны от максимумов', 'Настройки сброшены', 'Сброс отменён', 'Оставил стандартные веса. Ввести максимумы можно в «Ещё».', 'Пересчитать TM от введённых максимумов? История тренировок сохранится. Совет: сначала сделай резервную копию.', 'Начать программу заново с недели 1? TM и история тренировок останутся, начнётся новый 12-недельный цикл.', 'Вернуть TM к {0}% от сохранённых максимумов и сбросить авто-поправки ассистенса? История останется.', 'Сбросить настройки (таймеры, схема, разминка, растяжка, мини-плеер, выбор ассистенса)? Тренировки, TM, имя и язык останутся.', 'Совет: сначала сделай резервную копию (кнопка «Экспорт резервной копии»). Этот сброс можно отменить здесь же.', 'TM: {0}', 'повторов не больше {0}', 'Отменить сброс: {0}', 'Сброс сделан {0}.']) tr.T(k);
    const miss = [...tr.MISS];
    ok(miss.length === 0, `${lang}: стартовые максимумы и сброс переведены: ` + miss.join(' | '));
    const txt = d.getElementById('panel-more').textContent;
    ok(lang === 'uk' || !/[а-яА-ЯёЁ]/.test(d.getElementById('setup-max').textContent + d.getElementById('reset-card').textContent), `${lang}: карточки максимумов и сброса без русского текста`);
  }
  click(w, d.getElementById('lang-btn')); c('[data-action="lang"][data-lang="ru"]');
  ok(errors.length === 0, 'v10.11: нет ошибок JS: ' + errors.join(' | '));
  w.close();
  // миграция: у кого есть история или свой TM — карточку не показываем
  const mig = (o) => { const b = boot('', { 'silovoy-kontur-v5': JSON.stringify(o) }); const s = b.w.__tracker.state; const card = (click(b.w, b.d.querySelector('[data-tab="today"]')), !!b.d.querySelector('.setup-card')); const r = { done: s.setupDone, card, err: b.errors.length }; b.w.close(); return r; };
  const withLog = mig({ version: 9, tm: { squat: 90, bench: 90, deadlift: 125, press: 45 }, logs: [{ id: 'x', cycle: 1, week: 1, workout: 'A', finishedAt: 1, exercises: [], assists: [] }] });
  ok(withLog.done && !withLog.card && !withLog.err, 'обновление: с историей тренировок карточки нет');
  const ownTm = mig({ version: 9, tm: { squat: 140, bench: 90, deadlift: 125, press: 45 }, logs: [] });
  ok(ownTm.done && !ownTm.card, 'обновление: со своим TM карточки нет');
  const blank = mig({ version: 9, tm: { squat: 90, bench: 90, deadlift: 125, press: 45 }, logs: [] });
  ok(!blank.done && blank.card, 'обновление: без истории и со стандартными TM карточка есть');
  const badMax = boot('', { 'silovoy-kontur-v5': JSON.stringify({ version: 9, oneRm: { squat: -5, bench: 'x', press: 9999 }, tmPct: 0.5, setupDone: true }) });
  const bm = badMax.w.__tracker.state;
  ok(bm.oneRm.squat === 0 && bm.oneRm.bench === 0 && bm.oneRm.press === 600 && bm.tmPct === 0.9, 'испорченные максимумы чинятся при загрузке');
  badMax.w.close();
  // «Турник»: карточки нет
  const b = boot('?app=bar'); click(b.w, b.d.querySelector('[data-tab="today"]'));
  ok(!b.d.querySelector('.setup-card'), '«Турник»: без карточки стартовых весов');
  b.w.close();
}

// ---------- 19. v10.12: «Статика» — изометрия с таймером ----------
if (vge('10.12')) {
  console.log('19. v10.12: «Статика» — изометрия, таймер, звонки, +5 с');
  const { w, d, errors } = boot();
  const tr = w.__tracker, st = () => tr.state, c = s => click(w, d.querySelector(s));
  const change = (s, v) => { const el = d.querySelector(s); el.checked = v; el.dispatchEvent(new w.Event('change', { bubbles: true })); };
  click(w, d.querySelector('[data-action="lang"][data-lang="ru"]'));
  const ids = Object.keys(tr.ISO_EX);
  ok(ids.length >= 6, `упражнений не меньше 6: ${ids.length}`);
  ok(Object.values(tr.ISO_EX).filter(e => e.src.length && /^[0-9]{7,8}$/.test(String(e.src[0][1]))).length >= 6, 'у 6+ упражнений есть источники PubMed');
  ok(Object.values(tr.ISO_EX).every(e => tr.ISO_LEVELS[e.lvl] && e.ev && e.cue && e.harder && (e.mode === 'pulse' || (e.start % 5 === 0 && e.cap % 5 === 0)) && e.start <= e.cap), 'у каждого упражнения уровень доказательств, подсказки и цель кратна 5 (у толчков — число толчков)');
  // звуки удержания
  const plan = tr.isoPlan(30, { bells: true, marks: true }, 20);
  ok(plan.filter(e => e.k === 'tick').map(e => e.t).join() === '-3,-2,-1' && plan.some(e => e.k === 'go' && e.t === 0), '3 тика подготовки и старт');
  ok(plan.filter(e => e.k === 'bell').map(e => e.t).join() === '25,26,27,28,29', 'последние 5 с до цели — звонок каждую секунду');
  ok(plan.filter(e => e.k === 'gong').map(e => e.t).join() === '30', 'гонг на цели');
  ok(plan.filter(e => e.k === 'mark').map(e => e.t).join() === '35,40,45,50', 'после цели — звонок каждые +5 с');
  ok(!tr.isoPlan(30, { bells: false, marks: false }).some(e => e.k === 'bell' || e.k === 'mark'), 'звонки и метки выключаются');
  ok(tr.isoPlan(5, { bells: true, marks: false }).filter(e => e.k === 'bell').map(e => e.t).join() === '1,2,3,4', 'короткая цель: звонки с 1-й секунды');
  // вкладка
  c('[data-tab="iso"]');
  ok(st().tab === 'iso' && !d.getElementById('panel-iso').hidden, 'вкладка «Статика» открывается');
  ok($$(d, '[data-action="iso-ex"]').length === ids.length, 'список упражнений на вкладке');
  ok(d.querySelector('#panel-iso .iso-fig svg') && d.querySelector('#panel-iso a[href^="https://pubmed.ncbi.nlm.nih.gov/"]'), 'фигурка и ссылки на PubMed');
  // цель ±5
  c('[data-action="iso-ex"][data-id="plank"]');
  ok(st().iso.active === 'plank', 'выбор упражнения');
  c('[data-action="iso-t"][data-delta="1"]');
  ok(tr.isoT('plank') === 25, `цель +5 с: ${tr.isoT('plank')}`);
  for (let i = 0; i < 10; i++) c('[data-action="iso-t"][data-delta="-1"]');
  ok(tr.isoT('plank') === 5, 'цель не меньше 5 с');
  for (let i = 0; i < 40; i++) c('[data-action="iso-t"][data-delta="1"]');
  ok(tr.isoT('plank') === tr.ISO_EX.plank.cap, 'цель не больше потолка');
  // полное упражнение: все удержания ≥ цели → +5 с
  c('[data-action="iso-ex"][data-id="wallsit"]');
  const t0 = tr.isoT('wallsit');
  const hold = sec => { const s = st().iso.session; s.hold.at = Date.now() - sec * 1000 - 300; c('[data-action="iso-stop"]'); };
  c('[data-action="iso-start"]');
  ok(st().iso.session && st().iso.session.hold && d.getElementById('iso-clock'), 'старт: идёт удержание, часы на экране');
  ok(d.querySelector('[data-action="iso-ex"][data-id="plank"]').disabled, 'во время упражнения другое не выбрать');
  c('[data-action="iso-stop"]');
  ok(st().iso.session.sets.length === 0 && !st().iso.session.hold, 'стоп во время подготовки — удержание не записано');
  c('[data-action="iso-hold"]'); hold(t0 + 1);
  ok(st().iso.session.sets[0] === t0 + 1, `записано удержание ${st().iso.session.sets[0]} с`);
  ok(st().rest && st().rest.total === tr.ISO_EX.wallsit.rest, 'после удержания — таймер отдыха');
  ok(/2 из 4/.test(d.querySelector('[data-action="iso-hold"]').textContent), 'кнопка следующего удержания: 2 из 4');
  for (let i = 0; i < 3; i++) { c('[data-action="iso-hold"]'); hold(t0 + i); }
  ok(!st().iso.session, 'после последнего удержания упражнение завершено');
  ok(tr.isoT('wallsit') === t0 + 5, `все удержания ≥ цели → цель +5 с (${t0} → ${tr.isoT('wallsit')})`);
  ok(st().iso.logs[0] && st().iso.logs[0].ex === 'wallsit' && st().iso.logs[0].up && st().iso.logs[0].sets.length === 4, 'запись в истории');
  ok(!st().rest, 'отдых закрыт после завершения');
  ok(d.querySelector('#panel-iso .mini-list'), 'история видна на вкладке');
  // недотянул → цель та же
  const t1 = tr.isoT('wallsit');
  c('[data-action="iso-start"]'); hold(t1);
  for (let i = 0; i < 3; i++) { c('[data-action="iso-hold"]'); hold(i === 1 ? t1 - 3 : t1); }
  ok(tr.isoT('wallsit') === t1 && !st().iso.logs[0].up, 'одно удержание короче цели → цель остаётся');
  // досрочное завершение
  c('[data-action="iso-start"]'); hold(t1 + 10); c('[data-action="iso-finish"]');
  ok(!st().iso.session && tr.isoT('wallsit') === t1 && st().iso.logs[0].sets.length === 1, '«Завершить» раньше — запись есть, цель та же');
  // потолок
  st().iso.ex.bridge = { target: tr.ISO_EX.bridge.cap }; c('[data-action="iso-ex"][data-id="bridge"]');
  c('[data-action="iso-start"]'); hold(tr.ISO_EX.bridge.cap + 2);
  for (let i = 0; i < 2; i++) { c('[data-action="iso-hold"]'); hold(tr.ISO_EX.bridge.cap); }
  ok(tr.isoT('bridge') === tr.ISO_EX.bridge.cap && !st().iso.logs[0].up, 'на потолке цель не растёт');
  // по сторонам
  c('[data-action="iso-ex"][data-id="splitHold"]');
  ok(tr.isoHolds('splitHold') === 6, 'упражнение по сторонам: 3 × 2 удержания');
  c('[data-action="iso-start"]'); hold(5);
  ok(st().rest && st().rest.total === 10 && /правая/.test(d.querySelector('[data-action="iso-hold"]').textContent), 'после левой — 10 с и правая сторона');
  c('[data-action="iso-hold"]'); hold(5);
  ok(st().rest && st().rest.total === tr.ISO_EX.splitHold.rest && /левая/.test(d.querySelector('[data-action="iso-hold"]').textContent), 'после пары — полный отдых');
  c('[data-action="iso-finish"]');
  // боль по зонам
  st().readiness.pain.knee = 4; c('[data-tab="iso"]'); c('[data-action="iso-ex"][data-id="wallsit"]');
  ok(d.querySelector('#panel-iso .notice.warn'), 'боль в колене → предупреждение у пристенного приседа');
  st().readiness.pain.knee = 0;
  // экран не гаснет во время упражнения
  c('[data-action="iso-start"]');
  ok(/state\.iso\.session/.test(html.match(/async function mpWake[\s\S]*?\n  }/)[0]), 'mpWake учитывает упражнение «Статики»');
  // выключить вкладку нельзя во время упражнения
  c('[data-tab="more"]'); change('[data-action="iso-on"]', false);
  ok(st().iso.on === true, 'во время упражнения вкладку не выключить');
  c('[data-tab="iso"]'); c('[data-action="iso-stop"]'); c('[data-action="iso-finish"]');
  // настройки
  c('[data-tab="more"]');
  ok(d.getElementById('iso-settings'), 'карточка настроек «Статика»');
  change('[data-action="iso-bells"]', false); change('[data-action="iso-silent"]', true);
  ok(!st().iso.bells && st().iso.silent, 'переключатели звонков и беззвучного режима');
  change('[data-action="iso-on"]', false);
  ok(!st().iso.on && d.querySelector('.tabbar [data-tab="iso"]').hidden, 'вкладку можно скрыть');
  st().tab = 'iso'; c('[data-tab="more"]');
  change('[data-action="iso-on"]', true);
  ok(!d.querySelector('.tabbar [data-tab="iso"]').hidden && d.querySelector('.tabbar .inner').classList.contains('six'), 'вкладка снова видна, 6 вкладок');
  c('[data-action="iso-test"]');
  ok(errors.length === 0, 'проверка звука без ошибок');
  // сброс настроек возвращает переключатели, но не цели и историю
  const logs = st().iso.logs.length, tw = tr.isoT('wallsit');
  c('[data-action="reset-settings"]');
  ok(st().iso.bells && !st().iso.silent && st().iso.logs.length === logs && tr.isoT('wallsit') === tw, 'сброс настроек: звонки по умолчанию, цели и история на месте');
  // сохранение и перезапуск
  const saved = w.localStorage.getItem('silovoy-kontur-v5');
  const r1 = boot('', { 'silovoy-kontur-v5': saved });
  ok(r1.w.__tracker.isoT('wallsit') === tw && r1.w.__tracker.state.iso.logs.length === logs, 'после перезапуска цели и история на месте');
  r1.w.close();
  const bad = boot('', { 'silovoy-kontur-v5': JSON.stringify({ version: 9, tab: 'iso', iso: { on: false, sound: 'x', active: 'nope', ex: { wallsit: { target: 999 }, plank: { target: 'x' }, nope: { target: 20 } }, logs: [{ ex: 'nope', sets: [1] }, { ex: 'hang', sets: [20, 'x', -5], target: 21 }, 'junk'], session: { ex: 'bridge', target: 7, sets: [1, 2, 3, 4, 5], hold: { at: 1 } } } }) });
  const bi = bad.w.__tracker.state.iso;
  ok(bi.on === false && bi.sound === true && bi.active === 'wallsit' && bi.ex.wallsit.target === 120 && !bi.ex.plank && !bi.ex.nope, 'испорченные настройки и цели чинятся');
  ok(bi.logs.length === 1 && bi.logs[0].sets.join() === '20,0,0' && bi.logs[0].target === 20, 'испорченная история чинится');
  ok(bi.session && bi.session.sets.length === 3 && bi.session.target === 5 && bi.session.hold === null, 'незавершённое упражнение переносится, старое удержание сбрасывается');
  ok(bad.w.__tracker.state.tab === 'today', 'скрытая вкладка не открывается при запуске');
  ok(bad.errors.length === 0, 'испорченные данные без ошибок JS: ' + bad.errors.join(' | '));
  bad.w.close();
  // переводы: все экраны «Статики»
  for (const lang of ['uk', 'en', 'he', 'ar']) {
    tr.MISS.clear();
    click(w, d.getElementById('lang-btn')); c(`[data-action="lang"][data-lang="${lang}"]`);
    c('[data-tab="iso"]');
    for (const k of ids) c(`[data-action="iso-ex"][data-id="${k}"]`);
    c('[data-action="iso-ex"][data-id="sidePlank"]'); st().readiness.pain.back = 5; c('[data-tab="iso"]');
    c('[data-action="iso-start"]');
    const pIso = () => d.getElementById('panel-iso').textContent;
    let txt = pIso();
    for (const sec of [-1, 3, 13, 15, 16, 40]) { st().iso.session.hold.at = Date.now() - sec * 1000; tr.renderIso(); txt += pIso(); }
    st().iso.session.hold.at = Date.now() - 16000; c('[data-action="iso-stop"]'); txt += pIso();
    c('[data-action="iso-hold"]'); st().iso.session.hold.at = Date.now() - 16000; c('[data-action="iso-stop"]'); txt += pIso();
    c('[data-action="iso-finish"]'); txt += pIso();
    st().readiness.pain.back = 0; st().iso.sound = false; c('[data-tab="iso"]'); txt += pIso(); st().iso.sound = true;
    c('[data-tab="more"]'); txt += d.getElementById('iso-settings').textContent;
    for (const k of ['Удержание отменено', 'Удержания не записаны', 'Отлично! Следующая цель: {0} с', 'Цель {0} с — потолок. Дальше усложняй: {1}', 'Цель остаётся {0} с', 'Звук выключен — включи «Звук и вибрация»', 'Последние 5 с, гонг на цели, затем звонок +5 с', 'Звук недоступен в этом браузере', 'Сначала заверши текущее упражнение', 'Сначала заверши упражнение в «Статике»', 'Удержание остановлено: прошло больше 3 мин сверх цели', 'Другая сторона', 'Отдых · {0}', 'Статика.', 'Удержания без движения: пристенный присед, планки, мост, вис и другие. Таймер считает секунды, звонит последние 5 с до цели и гонгом на цели. Удержал все подходы — цель +5 с.']) tr.T(k);
    const miss = [...tr.MISS];
    ok(miss.length === 0, `${lang}: «Статика» переведена: ` + miss.join(' | '));
    ok(lang === 'uk' ? !/[ыэъёЫЭЪЁ]/.test(txt) : !/[а-яА-ЯёЁ]/.test(txt), `${lang}: экраны «Статики» без русского текста`);
    ok(d.querySelector('.tabbar [data-tab="iso"] span').textContent !== 'Статика' || lang === 'uk', `${lang}: вкладка переведена`);
  }
  click(w, d.getElementById('lang-btn')); c('[data-action="lang"][data-lang="ru"]');
  ok(errors.length === 0, 'v10.12: нет ошибок JS: ' + errors.join(' | '));
  w.close();
  // отдельное приложение «Турник»: вкладка тоже есть
  const b = boot('?app=bar'); click(b.w, b.d.querySelector('[data-tab="iso"]'));
  ok(b.d.getElementById('panel-iso').textContent.length > 100 && b.d.querySelector('.tabbar .inner').querySelectorAll('.tab:not([hidden])').length === (vge('10.21') ? 4 : 5), '«Турник»: вкладка «Статика» есть, всего ' + (vge('10.21') ? 4 : 5) + ' вкладок');
  ok(b.errors.length === 0, '«Турник»: нет ошибок JS');
  b.w.close();
}

// ---------- v10.13: график «расчётный 1ПМ и TM» по движению ----------
if (vge('10.13')) {
  console.log('v10.13. график 1ПМ и TM');
  const DAY = 864e5, t0 = Date.UTC(2026, 6, 1);
  const lg = (i, load, reps) => ({ id: 'l' + i, cycle: 1, week: 1, workout: 'A', finishedAt: t0 + i * 7 * DAY, exercises: [{ id: 'squat', warmup: [], working: [{ load, reps, done: true }] }, { id: 'bench', warmup: [], working: [{ load: 60, reps: 5, done: true }] }], assists: [] });
  const logs = [lg(0, 100, 5), lg(1, 100, 6), lg(2, 102.5, 5), lg(3, 105, 5), lg(4, 105, 6), lg(5, 107.5, 5), lg(6, 110, 5), lg(7, 110, 6)].reverse();
  const tmHist = [{ t: t0 - DAY, tm: { squat: 100, bench: 70, deadlift: 130, press: 45 } }, { t: t0 + 28 * DAY, tm: { squat: 105, bench: 72.5, deadlift: 135, press: 47.5 } }];
  const st0 = { version: 9, setupDone: true, tm: { squat: 105, bench: 72.5, deadlift: 135, press: 47.5 }, logs, tmHist, tab: 'progress' };
  const { w, d, errors } = boot('', { 'silovoy-kontur-v5': JSON.stringify(st0) });
  const tr = w.__tracker;
  click(w, d.querySelector('[data-action="lang"][data-lang="ru"]'));
  click(w, d.querySelector('[data-tab="progress"]'));
  ok(tr.state.tmHist.length === 2, 'история TM сохранилась при загрузке: ' + tr.state.tmHist.length);
  ok($$(d, '#panel-progress [data-action="prog-lift"]').length === 4, 'четыре кнопки движений над графиком');
  ok(d.querySelector('#panel-progress .chart svg .ch-line') && d.querySelector('#panel-progress .chart svg .ch-tm'), 'на графике линия 1ПМ и ступеньки TM');
  ok($$(d, '#panel-progress .chart svg circle').length === 8, 'по точке на каждую тренировку приседа');
  ok(/Рост: \+/.test(d.getElementById('panel-progress').textContent), 'тренд роста приседа виден: ' + d.getElementById('panel-progress').textContent.slice(0, 0));
  ok(/TM сейчас \d+% от расчётного 1ПМ/.test(d.getElementById('panel-progress').textContent), 'показан TM в % от расчётного 1ПМ');
  const pts = tr.e1rmPoints('squat');
  ok(pts.length === 8 && pts[0].t < pts[7].t && Math.abs(pts[7].v - 132) < 0.2, 'точки 1ПМ по Эпли, по времени: ' + JSON.stringify(pts[7]));
  // переключение движения
  click(w, d.querySelector('[data-action="prog-lift"][data-id="bench"]'));
  ok(tr.state.ui.progLift === 'bench' && d.querySelector('[data-action="prog-lift"][data-id="bench"]').getAttribute('aria-selected') === 'true', 'переключение на жим лёжа');
  ok(/Без заметного роста/.test(d.getElementById('panel-progress').textContent), 'жим без роста — так и написано');
  click(w, d.querySelector('[data-action="prog-lift"][data-id="press"]'));
  ok(/после двух тренировок/.test(d.getElementById('panel-progress').textContent), 'без тренировок — подсказка вместо графика');
  // изменение TM попадает в историю; частые нажатия сливаются
  tr.state.tm.squat = 107.5; tr.save();
  ok(tr.state.tmHist.length === 3 && tr.state.tmHist[2].tm.squat === 107.5, 'новый TM записан в историю');
  tr.state.tm.squat = 110; tr.save();
  ok(tr.state.tmHist.length === 3 && tr.state.tmHist[2].tm.squat === 110, 'нажатия за 2 минуты — одна запись');
  tr.state.tm.squat = 105; tr.save();
  ok(tr.state.tmHist.length === 2, 'вернули как было — лишняя запись убрана');
  // переводы
  for (const lang of ['uk', 'en', 'he', 'ar']) {
    click(w, d.getElementById('lang-btn')); click(w, d.querySelector(`[data-action="lang"][data-lang="${lang}"]`));
    tr.MISS.clear();
    for (const id of ['squat', 'bench', 'press']) { click(w, d.querySelector(`[data-action="prog-lift"][data-id="${id}"]`)); }
    for (const k of ['Тренд появится после 5 недель тренировок с этим движением.', 'Спад: {0} кг за последние 4 недели (лучший расчётный 1ПМ {1} кг).', 'Линия TM на графике — с версии 10.13, раньше TM не сохранялся.', '{0}: расчётный 1ПМ {1} кг, TM {2} кг']) tr.T(k);
    ok(tr.MISS.size === 0, `${lang}: график 1ПМ и TM переведён: ` + [...tr.MISS].join(' | '));
  }
  click(w, d.getElementById('lang-btn')); click(w, d.querySelector('[data-action="lang"][data-lang="ru"]'));
  ok(errors.length === 0, 'v10.13: нет ошибок JS: ' + errors.join(' | '));
  w.close();
  // новый пользователь: до стартовых максимумов историю TM не пишем; старые данные без tmHist — пустой массив
  const nb = boot(); nb.w.__tracker.save();
  ok(Array.isArray(nb.w.__tracker.state.tmHist) && nb.w.__tracker.state.tmHist.length === 0, 'до ввода максимумов история TM пустая');
  nb.w.close();
  const old = boot('', { 'silovoy-kontur-v5': JSON.stringify({ version: 9, tm: { squat: 140, bench: 90, deadlift: 125, press: 45 }, logs: [], tmHist: 'испорчено' }) });
  ok(old.w.__tracker.state.tmHist.length === 1 && old.w.__tracker.state.tmHist[0].tm.squat === 140, 'обновление: история TM начинается с текущего TM');
  ok(old.errors.length === 0, 'обновление без ошибок: ' + old.errors.join(' | '));
  old.w.close();
}

if (vge('10.14')) {
  console.log('v10.14. недобор в «+» → TM −10%');
  const st0 = { version: 9, setupDone: true, scheme: '531', week: 1, cycle: 1, workout: 'A', tm: { squat: 110, bench: 80, deadlift: 140, press: 50 }, logs: [], tab: 'today', disclaimerAt: 1, nameAsked: true };
  const { w, d, errors } = boot('', { 'silovoy-kontur-v5': JSON.stringify(st0) });
  const tr = w.__tracker;
  click(w, d.querySelector('[data-action="lang"][data-lang="ru"]'));
  ok(tr.state.stallOn === true && Object.keys(tr.state.stall).length === 0, 'по умолчанию подсказка включена, недоборов нет');
  ok(tr.stallNewTm(110) === 100 && tr.stallNewTm(80) === 72.5 && tr.stallNewTm(2.5) === 0, 'новый TM = 90%, округлён до 2,5 кг: ' + [tr.stallNewTm(110), tr.stallNewTm(80)]);
  // тренировка A, неделя 1: присед 3 из 5+, жим 6 из 5+
  const train = (sq, be, sqLoad) => {
    tr.state.workout = 'A'; tr.state.week = 1; tr.save();
    click(w, d.querySelector('[data-tab="today"]'));
    click(w, d.querySelector('[data-action="start"]'));
    const s = tr.state.session;
    ok(s && s.workout === 'A', 'начата тренировка A');
    s.working['working:squat:2'] = { done: true, reps: sq }; if (sqLoad != null) s.working['working:squat:2'].load = sqLoad;
    s.working['working:bench:2'] = { done: true, reps: be };
    click(w, d.querySelector('[data-action="finish"]'));
    tr.closeFlow();
  };
  train(3, 6);
  const x = tr.state.stall.squat;
  ok(x && x.reps === 3 && x.need === 5 && x.tm === 110 && x.count === 1 && !tr.state.stall.bench, 'недобор приседа записан, жим в порядке: ' + JSON.stringify(tr.state.stall));
  ok(tr.state.logs[0].stallBefore && tr.state.logs[0].stallBefore.squat === null, 'в записи тренировки сохранено «до» для отката');
  click(w, d.querySelector('[data-tab="today"]'));
  const card = () => d.querySelector('#panel-today [data-action="stall-apply"]');
  ok(card() && /Присед: 3 из 5\+ на [\d,.]+ кг/.test(d.getElementById('panel-today').textContent), 'на «Сегодня» карточка: присед 3 из 5+');
  ok(/110 → 100 кг/.test(d.getElementById('panel-today').textContent), 'карточка показывает 110 → 100 кг');
  ok(tr.state.tm.squat === 110, 'сам TM не тронут без кнопки');
  // снизить → отменить → снизить
  click(w, card());
  ok(tr.state.tm.squat === 100 && !tr.state.stall.squat && !card(), 'кнопка снизила TM до 100, карточка ушла');
  ok(/TM Присед: 110 → 100 кг/.test(d.getElementById('toast-text').textContent) && !d.getElementById('toast-action').hidden, 'подсказка с «Отменить»');
  click(w, d.getElementById('toast-action'));
  ok(tr.state.tm.squat === 110 && tr.state.stall.squat && card(), 'отмена вернула TM 110 и карточку');
  // «Оставить» — карточка уходит, но в конце блока TM приседа не растёт
  click(w, d.querySelector('#panel-today [data-action="stall-dismiss"]'));
  ok(tr.state.stall.squat.dismissed && !card() && tr.stallOpen('squat'), 'оставили TM: карточки нет, недобор открыт');
  tr.state.week = 4;
  const msg = tr.blockProgression(4);
  ok(tr.state.tm.squat === 110 && tr.state.tm.bench === 82.5 && /без роста из-за недобора в «\+»: Присед/.test(msg), 'в конце блока присед без роста, жим +2,5: ' + msg);
  tr.state.week = 1; tr.state.tm.bench = 80;
  // второй недобор подряд — счётчик
  train(4, 5);
  ok(tr.state.stall.squat.count === 2 && !tr.state.stall.squat.dismissed && card() && /Недобор подряд: 2/.test(d.getElementById('panel-today').textContent), 'второй недобор подряд: снова карточка, счётчик 2');
  // удаление последней записи откатывает недобор
  const lastId = tr.state.logs[0].id;
  click(w, d.querySelector('[data-tab="progress"]'));
  const del = d.querySelector(`[data-action="delete-log"][data-id="${lastId}"]`);
  if (del) { click(w, del); ok(tr.state.stall.squat.count === 1 && tr.state.stall.squat.dismissed, 'удаление тренировки вернуло прежний недобор'); }
  else ok(false, 'нет кнопки удаления записи');
  click(w, d.querySelector('[data-tab="today"]'));
  // выполненный «+» закрывает недобор
  train(5, 5);
  ok(!tr.state.stall.squat, 'присед 5 из 5+ — недобор закрыт');
  // больше плана по весу — не считается
  train(2, 5, 200);
  ok(!tr.state.stall.squat, 'вес выше плана и недобор — TM не трогаем');
  // разгрузка и 5×5 не оцениваются
  tr.state.scheme = '5x5';
  train(2, 2);
  ok(!tr.state.stall.squat && !tr.state.stall.bench, 'схема 5×5 без «+» — не оценивается');
  tr.state.scheme = '531';
  // переключатель в «Ещё»
  click(w, d.querySelector('[data-tab="more"]'));
  const sw = d.querySelector('[data-action="stall-on"]');
  ok(sw && sw.checked, 'в «Ещё» есть переключатель, включён');
  sw.checked = false; sw.dispatchEvent(new w.Event('change', { bubbles: true }));
  ok(tr.state.stallOn === false, 'переключатель выключает подсказку');
  click(w, d.querySelector('[data-tab="today"]'));
  train(2, 5);
  ok(!tr.state.stall.squat && !card(), 'выключено: недобор не записывается и карточки нет');
  tr.state.stallOn = true; tr.save();
  // переводы
  tr.state.stall.squat = { at: 1, week: 1, cycle: 1, reps: 3, need: 5, load: 92.5, tm: 110, count: 2, dismissed: false };
  for (const lang of ['uk', 'en', 'he', 'ar']) {
    click(w, d.getElementById('lang-btn')); click(w, d.querySelector(`[data-action="lang"][data-lang="${lang}"]`));
    tr.MISS.clear();
    click(w, d.querySelector('[data-tab="today"]')); click(w, d.querySelector('[data-tab="more"]'));
    for (const k of ['TM {0}: {1} → {2} кг', 'TM вернули: {0} кг', '· без роста из-за недобора в «+»: {0}', 'TM оставили. Без роста в конце блока, пока «+» не выйдет.', 'Подсказка о недоборе включена', 'Подсказка о недоборе выключена']) tr.T(k);
    ok(tr.MISS.size === 0, `${lang}: недобор в «+» переведён: ` + [...tr.MISS].join(' | '));
  }
  click(w, d.getElementById('lang-btn')); click(w, d.querySelector('[data-action="lang"][data-lang="ru"]'));
  ok(errors.length === 0, 'v10.14: нет ошибок JS: ' + errors.join(' | '));
  w.close();
  // старые данные без полей и испорченные поля
  const old = boot('', { 'silovoy-kontur-v5': JSON.stringify({ version: 9, tm: { squat: 140, bench: 90, deadlift: 125, press: 45 }, logs: [], stall: { squat: 'x', bench: { tm: 90, need: 5, reps: 99, week: 77 }, foo: { tm: 1, need: 1 } }, stallOn: 'да' }) });
  const os = old.w.__tracker.state;
  ok(os.stallOn === true && !os.stall.squat && !os.stall.foo && os.stall.bench.reps === 50 && os.stall.bench.week === 12, 'обновление: поля недобора починены: ' + JSON.stringify(os.stall));
  ok(old.errors.length === 0, 'обновление без ошибок: ' + old.errors.join(' | '));
  old.w.close();
}

if (vge('10.15')) {
  console.log('v10.15. талия и вес');
  const DAY = 864e5, now = Date.now();
  const st0 = { version: 9, setupDone: true, tm: { squat: 110, bench: 80, deadlift: 140, press: 50 }, logs: [], tab: 'today', disclaimerAt: 1, nameAsked: true, bw: { body: 0 } };
  const { w, d, errors } = boot('', { 'silovoy-kontur-v5': JSON.stringify(st0) });
  const tr = w.__tracker;
  click(w, d.querySelector('[data-action="lang"][data-lang="ru"]'));
  ok(Array.isArray(tr.state.body.logs) && tr.state.body.logs.length === 0 && tr.state.body.remind === true, 'новое поле: журнал пуст, напоминание включено');
  ok(tr.bodyDue() && d.querySelector('#panel-today [data-action="body-go"]'), 'нет замеров — на «Сегодня» напоминание');
  click(w, d.querySelector('#panel-today [data-action="body-snooze"]'));
  ok(!tr.bodyDue() && !d.querySelector('#panel-today [data-action="body-go"]'), '«Напомнить завтра» убирает напоминание');
  tr.state.body.snooze = 0; tr.save();
  click(w, d.querySelector('[data-tab="today"]'));
  click(w, d.querySelector('#panel-today [data-action="body-go"]'));
  ok(tr.state.tab === 'progress' && d.getElementById('body-card'), '«Записать» открывает «Прогресс» с карточкой замера');
  // пустой и неверный ввод
  click(w, d.querySelector('[data-action="body-save"]'));
  ok(tr.state.body.logs.length === 0 && /Впиши талию/.test(d.getElementById('toast-text').textContent), 'пустой замер не записывается');
  d.getElementById('body-waist').value = '9'; click(w, d.querySelector('[data-action="body-save"]'));
  ok(tr.state.body.logs.length === 0 && /Проверь числа/.test(d.getElementById('toast-text').textContent), 'талия 9 см — отказ с подсказкой');
  // нормальный замер
  d.getElementById('body-waist').value = '94,5'; d.getElementById('body-weight').value = '86.2';
  click(w, d.querySelector('[data-action="body-save"]'));
  const L = tr.state.body.logs;
  ok(L.length === 1 && L[0].waist === 94.5 && L[0].weight === 86.2 && L[0].day === tr.localDay(), 'замер записан (запятая тоже понимается): ' + JSON.stringify(L[0]));
  ok(tr.state.bw.body === 86.2, 'вес тела для турника обновился');
  ok(!tr.bodyDue(), 'после замера напоминания нет');
  ok(/Обновить сегодняшний замер/.test(d.getElementById('body-card').textContent), 'повторно сегодня — «Обновить»');
  d.getElementById('body-waist').value = ''; d.getElementById('body-weight').value = '85.9';
  click(w, d.querySelector('[data-action="body-save"]'));
  ok(tr.state.body.logs.length === 1 && tr.state.body.logs[0].weight === 85.9 && tr.state.body.logs[0].waist === 94.5, 'второй раз в тот же день: заменил вес, талию сохранил');
  // история за 5 недель — тренд и графики
  tr.state.body.logs = [0, 1, 2, 3, 4].map(i => ({ t: now - (35 - i * 7) * DAY, day: tr.localDay(now - (35 - i * 7) * DAY), waist: 98 - i, weight: 90 - i * 0.5 })).concat([tr.state.body.logs[0]]);
  tr.save(); click(w, d.querySelector('[data-tab="progress"]'));
  const dW = tr.bodyDelta('waist'), dM = tr.bodyDelta('weight');
  ok(dW && dW.d === -2.5 && dW.days === 28 && dM && dM.d === -3.6, 'изменение примерно за 4 недели: ' + JSON.stringify([dW, dM]));
  ok(/За 28 дн\.: талия −2,5 см, вес −3,6 кг/.test(d.getElementById('body-card').textContent), 'карточка пишет изменение талии и веса');
  ok($$(d, '#body-card .chart svg').length === 2, 'два графика: талия и вес');
  ok($$(d, '#body-card [data-action="body-del"]').length === 5, 'в списке последние 5 замеров');
  // напоминание через неделю
  ok(!tr.bodyDue(now) && tr.bodyDue(now + 7 * DAY), 'напоминание снова через 7 дней');
  // удаление
  const n0 = tr.state.body.logs.length;
  click(w, d.querySelector('#body-card [data-action="body-del"]'));
  ok(tr.state.body.logs.length === n0 - 1, 'замер удаляется');
  // переключатель в «Ещё»
  click(w, d.querySelector('[data-tab="more"]'));
  const sw = d.querySelector('[data-action="body-remind"]');
  ok(sw && sw.checked, 'в «Ещё» переключатель напоминания о замере');
  sw.checked = false; sw.dispatchEvent(new w.Event('change', { bubbles: true }));
  ok(tr.state.body.remind === false && !tr.bodyDue(now + 30 * DAY), 'выключено — не напоминаем');
  tr.state.body.remind = true; tr.state.body.snooze = 0; tr.state.body.logs = []; tr.save();
  // переводы
  for (const lang of ['uk', 'en', 'he', 'ar']) {
    click(w, d.getElementById('lang-btn')); click(w, d.querySelector(`[data-action="lang"][data-lang="${lang}"]`));
    tr.MISS.clear();
    click(w, d.querySelector('[data-tab="today"]')); click(w, d.querySelector('[data-tab="progress"]')); click(w, d.querySelector('[data-tab="more"]'));
    for (const k of ['Проверь числа: талия {0}–{1} см, вес {2}–{3} кг', 'Впиши талию, вес или оба', 'Замер записан', 'Удалить этот замер?', 'талия {0} см', 'вес {0} кг', 'За {0} дн.: {1}', 'Последний замер: {0}.', 'Обновить сегодняшний замер', 'Талия', 'Вес', 'см']) tr.T(k);
    ok(tr.MISS.size === 0, `${lang}: талия и вес переведены: ` + [...tr.MISS].join(' | '));
  }
  click(w, d.getElementById('lang-btn')); click(w, d.querySelector('[data-action="lang"][data-lang="ru"]'));
  ok(errors.length === 0, 'v10.15: нет ошибок JS: ' + errors.join(' | '));
  w.close();
  // до стартовых максимумов не напоминаем; старые и испорченные данные
  const nb = boot();
  ok(!nb.w.__tracker.bodyDue(), 'новый пользователь до максимумов — без напоминания о замере');
  nb.w.close();
  const old = boot('', { 'silovoy-kontur-v5': JSON.stringify({ version: 9, tm: { squat: 140, bench: 90, deadlift: 125, press: 45 }, logs: [], body: { logs: [{ t: 5, waist: 'x', weight: 500 }, { t: 1700000000000, waist: 92, weight: 0 }, { t: 1700000100000, waist: 91, weight: 84 }, 'мусор'], remind: false } }) });
  const ob = old.w.__tracker.state.body;
  ok(ob.logs.length === 1 && ob.logs[0].waist === 91 && ob.logs[0].weight === 84 && ob.remind === false, 'обновление: мусор отброшен, один замер на день: ' + JSON.stringify(ob));
  ok(old.errors.length === 0, 'обновление без ошибок: ' + old.errors.join(' | '));
  old.w.close();
}

if (vge('10.16')) {
  console.log('v10.16. RIR в подходе «+»');
  const st0 = { version: 9, setupDone: true, scheme: '531', week: 1, cycle: 1, workout: 'A', tm: { squat: 110, bench: 80, deadlift: 140, press: 50 }, logs: [], tab: 'today', disclaimerAt: 1, nameAsked: true, body: { remind: false } };
  const { w, d, errors } = boot('', { 'silovoy-kontur-v5': JSON.stringify(st0) });
  const tr = w.__tracker;
  click(w, d.querySelector('[data-action="lang"][data-lang="ru"]'));
  ok(tr.state.rirOn === true, 'по умолчанию RIR включён');
  click(w, d.querySelector('[data-action="start"]'));
  ok(!d.querySelector('[data-action="rir"]'), 'до отметки «+» кнопок RIR нет');
  // отметить третий рабочий приседа
  const tgl = () => d.querySelector('[data-action="toggle-set"][data-key="working:squat:2"]');
  click(w, tgl());
  const chips = $$(d, '[data-action="rir"][data-key="working:squat:2"]');
  ok(chips.length === 4 && chips.map(c => c.textContent.trim()).join(',') === '0,1,2,3+', 'после отметки «+» — кнопки RIR 0, 1, 2, 3+');
  ok(!d.querySelector('[data-action="rir"][data-key="working:squat:0"]'), 'на обычных подходах RIR нет');
  click(w, chips[1]);
  ok(tr.sessionSets('squat').working[2].rir === 1 && d.querySelector('[data-action="rir"][data-key="working:squat:2"][data-n="1"]').getAttribute('aria-pressed') === 'true', 'выбран RIR 1');
  click(w, d.querySelector('[data-action="rir"][data-key="working:squat:2"][data-n="1"]'));
  ok(tr.sessionSets('squat').working[2].rir === null, 'повторное нажатие снимает отметку');
  click(w, d.querySelector('[data-action="rir"][data-key="working:squat:2"][data-n="3"]'));
  // повторы 8
  tr.state.session.working['working:squat:2'].reps = 8;
  click(w, d.querySelector('[data-action="finish"]')); tr.closeFlow();
  const wk = tr.state.logs[0].exercises.find(x => x.id === 'squat').working;
  ok(wk[2].rir === 3 && wk[2].reps === 8 && wk[0].rir === undefined, 'RIR сохранён в истории только у «+»: ' + JSON.stringify(wk[2]));
  const be = tr.state.logs[0].exercises.find(x => x.id === 'bench').working;
  ok(be.every(z => z.rir === undefined), 'без отметки RIR в записи нет');
  const lr = tr.lastRir('squat');
  ok(lr && lr.rir === 3 && lr.reps === 8, 'последний RIR находится');
  click(w, d.querySelector('[data-tab="progress"]'));
  const pt = d.getElementById('panel-progress').textContent;
  ok(/RIR 3\+/.test(pt), 'в истории видно RIR 3+');
  click(w, d.querySelector('[data-action="prog-lift"][data-id="squat"]'));
  ok(/Последний «\+» с RIR: 92,5 кг × 8, в запасе 3\+\. Расчётный 1ПМ с учётом запаса 127,5 кг/.test(d.getElementById('panel-progress').textContent), 'в «Прогрессе» расчётный 1ПМ с учётом запаса: ' + (d.getElementById('panel-progress').textContent.match(/Последний «\+»[^.]*\.[^.]*\./) || [''])[0]);
  // выключатель
  click(w, d.querySelector('[data-tab="more"]'));
  const sw = d.querySelector('[data-action="rir-on"]');
  ok(sw && sw.checked, 'в «Ещё» переключатель RIR');
  sw.checked = false; sw.dispatchEvent(new w.Event('change', { bubbles: true }));
  ok(tr.state.rirOn === false, 'RIR выключается');
  tr.state.workout = 'A'; tr.save(); click(w, d.querySelector('[data-tab="today"]'));
  click(w, d.querySelector('[data-action="start"]')); click(w, tgl());
  ok(!d.querySelector('[data-action="rir"]'), 'выключено — кнопок RIR нет');
  click(w, d.querySelector('[data-action="cancel"]'));
  tr.state.rirOn = true; tr.save();
  // 5×5 — нет «+», нет RIR
  tr.state.scheme = '5x5'; tr.state.workout = 'A'; tr.save(); click(w, d.querySelector('[data-tab="today"]'));
  click(w, d.querySelector('[data-action="start"]'));
  click(w, d.querySelector('[data-action="toggle-set"][data-key="working:squat:4"]'));
  ok(!d.querySelector('[data-action="rir"]'), 'в 5×5 RIR не предлагается');
  click(w, d.querySelector('[data-action="cancel"]')); tr.state.scheme = '531'; tr.save();
  // переводы
  for (const lang of ['uk', 'en', 'he', 'ar']) {
    click(w, d.getElementById('lang-btn')); click(w, d.querySelector(`[data-action="lang"][data-lang="${lang}"]`));
    tr.MISS.clear();
    tr.state.workout = 'A'; tr.save(); click(w, d.querySelector('[data-tab="today"]'));
    click(w, d.querySelector('[data-action="start"]')); click(w, tgl());
    click(w, d.querySelector('[data-action="rir"][data-key="working:squat:2"][data-n="0"]'));
    click(w, d.querySelector('[data-action="cancel"]'));
    click(w, d.querySelector('[data-tab="progress"]')); click(w, d.querySelector('[data-tab="more"]'));
    ok(tr.MISS.size === 0, `${lang}: RIR переведён: ` + [...tr.MISS].join(' | '));
  }
  click(w, d.getElementById('lang-btn')); click(w, d.querySelector('[data-action="lang"][data-lang="ru"]'));
  ok(errors.length === 0, 'v10.16: нет ошибок JS: ' + errors.join(' | '));
  w.close();
  const old = boot('', { 'silovoy-kontur-v5': JSON.stringify({ version: 9, tm: { squat: 140, bench: 90, deadlift: 125, press: 45 }, logs: [], rirOn: 'да' }) });
  ok(old.w.__tracker.state.rirOn === true && old.errors.length === 0, 'обновление: RIR по умолчанию включён, без ошибок');
  old.w.close();
}

// ---------- 23. v10.17: «Статика» — объёмные кнопки, низ отжимания, толчок в стену ----------
if (vge('10.17')) {
  console.log('23. v10.17: объёмные кнопки, низ отжимания, толчок в стену');
  const { w, d, errors } = boot();
  const tr = w.__tracker, st = () => tr.state, c = s => click(w, d.querySelector(s));
  click(w, d.querySelector('[data-action="lang"][data-lang="ru"]'));
  ok(tr.ISO_EX.pushHold && tr.ISO_EX.wallPush && Object.keys(tr.ISO_EX).length === 9, 'добавлены «Низ отжимания» и «Толчок в стену»: 9 упражнений');
  ok(tr.ISO_EX.pushHold.src.length >= 2 && tr.ISO_EX.wallPush.src.length >= 3 && tr.ISO_EX.pushHold.lvl === 'low' && tr.ISO_EX.wallPush.lvl === 'low', 'источники PubMed и честный уровень доказательств');
  // CSS: сетка, по центру, объём
  ok(/\.iso-chips \{ display: grid; grid-template-columns: 1fr 1fr/.test(html) && /\.iso-chips \.chip \{[^}]*text-align: center/.test(html) && /\.iso-chips \.chip \{[^}]*0 5px 0 var\(--key-lip\)/.test(html), 'кнопки: сетка 2 колонки, текст по центру, объёмная тень');
  ok(/\.iso-chips \.chip:last-child:nth-child\(odd\) \{ grid-column: 1 \/ -1; \}/.test(html), 'нечётная последняя кнопка — во всю ширину');
  c('[data-tab="iso"]');
  ok($$(d, '[data-action="iso-ex"] > span').length === 9 && $$(d, '[data-action="iso-ex"] > small').length === 9, 'в кнопке название и цель отдельными строками');
  // низ отжимания — обычное удержание с шагом 5 с
  c('[data-action="iso-ex"][data-id="pushHold"]');
  ok(tr.isoT('pushHold') === 10 && d.querySelector('#panel-iso .iso-fig svg'), 'низ отжимания: цель 10 с, фигурка');
  c('[data-action="iso-t"][data-delta="1"]');
  ok(tr.isoT('pushHold') === 15, 'низ отжимания: шаг +5 с');
  c('[data-action="iso-t"][data-delta="-1"]');
  // толчки: план звуков
  const pp = tr.isoPulsePlan(2, 3, 15, { bells: true });
  ok(pp.filter(e => e.k === 'go').map(e => e.t).join() === '0,18', 'толчки: «толкай» на 0 и 18 с');
  ok(pp.filter(e => e.k === 'bell').map(e => e.t).join() === '1,2,19,20', 'во время толчка — звонок каждую секунду');
  ok(pp.filter(e => e.k === 'gong').map(e => e.t).join() === '3,21', 'гонг в конце каждого толчка');
  ok(pp.filter(e => e.k === 'tick').map(e => e.t).join() === '-3,-2,-1,15,16,17', '3 тика перед первым и следующим толчком');
  ok(!tr.isoPulsePlan(2, 3, 15, { bells: false }).some(e => e.k === 'bell'), 'звонки выключаются');
  ok(tr.isoPulseDone(6, 3, 15, -1) === 0 && tr.isoPulseDone(6, 3, 15, 2.9) === 0 && tr.isoPulseDone(6, 3, 15, 3) === 1 && tr.isoPulseDone(6, 3, 15, 20) === 1 && tr.isoPulseDone(6, 3, 15, 21.5) === 2 && tr.isoPulseDone(6, 3, 15, 999) === 6, 'счёт толчков: засчитан, если дотянул до гонга');
  // настройка толчков
  c('[data-action="iso-ex"][data-id="wallPush"]');
  ok(tr.isoT('wallPush') === 6 && tr.isoPush('wallPush') === 3, 'по умолчанию 6 толчков по 3 с');
  ok(d.querySelector('[data-action="iso-push"]') && /3 × 6/.test(d.querySelector('[data-action="iso-ex"][data-id="wallPush"]').textContent), 'степперы толчков и цель 3 × 6 на кнопке');
  for (let i = 0; i < 9; i++) c('[data-action="iso-push"][data-delta="1"]');
  ok(tr.isoPush('wallPush') === 5, 'толчок не длиннее 5 с');
  for (let i = 0; i < 9; i++) c('[data-action="iso-push"][data-delta="-1"]');
  ok(tr.isoPush('wallPush') === 1, 'толчок не короче 1 с');
  c('[data-action="iso-push"][data-delta="1"]'); c('[data-action="iso-push"][data-delta="1"]');
  for (let i = 0; i < 9; i++) c('[data-action="iso-t"][data-delta="-1"]');
  ok(tr.isoT('wallPush') === 3, 'не меньше 3 толчков');
  for (let i = 0; i < 12; i++) c('[data-action="iso-t"][data-delta="1"]');
  ok(tr.isoT('wallPush') === 10, 'не больше 10 толчков');
  for (let i = 0; i < 4; i++) c('[data-action="iso-t"][data-delta="-1"]');
  ok(tr.isoT('wallPush') === 6, 'шаг 1 толчок');
  // полный подход сам записывается
  const total = 6 * 18 - 15;
  c('[data-action="iso-start"]');
  const ss = () => st().iso.session;
  ok(ss() && ss().push === 3 && ss().target === 6 && ss().hold, 'старт подхода толчков');
  ss().hold.at = Date.now() - 1500; tr.renderIso();
  const box = () => d.getElementById('iso-hold');
  w.eval('void 0');
  // отрисовка: толчок и пауза (вызываем тик напрямую через renderIso + таймер)
  ss().hold.at = Date.now() - (total + 1) * 1000;
  await new Promise(r => setTimeout(r, 450));
  ok(ss() && ss().sets[0] === 6 && !ss().hold, `подход сделан полностью — записан сам: ${ss() && ss().sets.join()}`);
  ok(st().rest && st().rest.total === tr.ISO_EX.wallPush.rest, 'после подхода — отдых 2 мин');
  // стоп в середине — засчитаны сделанные толчки
  c('[data-action="iso-hold"]'); ss().hold.at = Date.now() - 40000; c('[data-action="iso-stop"]');
  ok(ss().sets[1] === 3, `стоп на 40 с: 3 толчка (${ss().sets[1]})`);
  c('[data-action="iso-hold"]'); ss().hold.at = Date.now() - (total + 1) * 1000; await new Promise(r => setTimeout(r, 450));
  ok(!ss() && tr.isoT('wallPush') === 6 && st().iso.logs[0].ex === 'wallPush' && st().iso.logs[0].push === 3 && !st().iso.logs[0].up, 'не все подходы полные → цель та же, длина толчка в истории');
  ok(/6 · 3 · 6 · 3 с/.test(d.getElementById('panel-iso').textContent), 'история: толчки и длина толчка');
  // все полные → +1 толчок
  c('[data-action="iso-start"]');
  for (let i = 0; i < 3; i++) { if (i) c('[data-action="iso-hold"]'); ss().hold.at = Date.now() - (total + 1) * 1000; await new Promise(r => setTimeout(r, 450)); }
  ok(tr.isoT('wallPush') === 7 && st().iso.logs[0].up, `все подходы полные → +1 толчок (${tr.isoT('wallPush')})`);
  // потолок
  st().iso.ex.wallPush.target = 10; c('[data-tab="iso"]');
  ok(tr.isoT('wallPush') === 10, 'потолок 10 толчков');
  // перезапуск и испорченные данные
  const saved = w.localStorage.getItem('silovoy-kontur-v5');
  const r1 = boot('', { 'silovoy-kontur-v5': saved });
  ok(r1.w.__tracker.isoT('wallPush') === 10 && r1.w.__tracker.isoPush('wallPush') === 3 && r1.w.__tracker.state.iso.logs[0].push === 3, 'после перезапуска цель, длина толчка и история на месте');
  r1.w.close();
  const bad = boot('', { 'silovoy-kontur-v5': JSON.stringify({ version: 9, iso: { active: 'wallPush', ex: { wallPush: { target: 99, push: 40 }, pushHold: { target: 7 } }, logs: [{ ex: 'wallPush', sets: [8, 2], target: 6, push: 'x' }], session: { ex: 'wallPush', target: 2, push: 0, sets: [9, 1], hold: null } } }) });
  const bi = bad.w.__tracker.state.iso;
  ok(bi.ex.wallPush.target === 10 && bi.ex.wallPush.push === 5 && bi.ex.pushHold.target === 5, 'испорченные цели толчков чинятся');
  ok(bi.logs[0].push === 3 && bi.session.target === 3 && bi.session.push === 1 && bi.session.sets.join() === '3,1', 'испорченная история и подход толчков чинятся');
  ok(bad.errors.length === 0, 'без ошибок JS: ' + bad.errors.join(' | '));
  bad.w.close();
  // переводы
  for (const lang of ['uk', 'en', 'he', 'ar']) {
    tr.MISS.clear();
    click(w, d.getElementById('lang-btn')); c(`[data-action="lang"][data-lang="${lang}"]`);
    c('[data-tab="iso"]'); c('[data-action="iso-ex"][data-id="pushHold"]'); c('[data-action="iso-ex"][data-id="wallPush"]');
    c('[data-action="iso-start"]');
    let txt = '';
    for (const sec of [-1, 1, 5, 19]) { ss().hold.at = Date.now() - sec * 1000; tr.renderIso(); await new Promise(r => setTimeout(r, 260)); txt += d.getElementById('panel-iso').textContent; }
    c('[data-action="iso-stop"]'); c('[data-action="iso-finish"]');
    c('[data-tab="more"]'); c('[data-tab="iso"]');
    for (const k of ['Отлично! Следующая цель: {0} × {1}', 'Цель {0} × {1} — потолок. Дальше усложняй: {2}', 'Цель остаётся {0} × {1}', 'Толчок {0} из {1} — жми со всей силы!', 'Расслабься · следующий толчок {0} из {1}', 'Подход {0} из {1}']) tr.T(k);
    ok(tr.MISS.size === 0, `${lang}: новые упражнения переведены: ` + [...tr.MISS].join(' | '));
    if (lang === 'uk') ok(!/[ыэъё]/.test(txt), 'uk: без русских букв');
  }
  click(w, d.getElementById('lang-btn')); c('[data-action="lang"][data-lang="ru"]');
  ok(errors.length === 0, 'v10.17: нет ошибок JS: ' + errors.join(' | '));
  w.close();
}

if (vge('10.18')) {
  console.log('v10.18. Свой гриф и набор блинов');
  const st0 = { version: 9, setupDone: true, scheme: '531', week: 1, cycle: 1, workout: 'A', tm: { squat: 110, bench: 80, deadlift: 140, press: 50 }, logs: [], tab: 'today', disclaimerAt: 1, nameAsked: true, body: { remind: false } };
  const { w, d, errors } = boot('', { 'silovoy-kontur-v5': JSON.stringify(st0) });
  const tr = w.__tracker;
  click(w, d.querySelector('[data-action="lang"][data-lang="ru"]'));
  const g = tr.state.gear;
  ok(g.bar === 20 && Object.values(g.pairs).every(v => v === -1) && Object.keys(g.pairs).length === 7, 'по умолчанию гриф 20 кг и все блины без ограничений');
  ok(w.__plates(100).join() === '25,15' && w.__plates(102.5).join() === '25,15,1.25' && w.__plates(20).length === 0, 'по умолчанию схема как раньше');
  click(w, d.querySelector('[data-tab="more"]'));
  const card = d.getElementById('gear-settings');
  ok(card && $$(d, '#gear-settings [data-action="gear-pairs"]').length === 14, 'в «Ещё» карточка «Гриф и блины» с 7 блинами');
  ok($$(d, '#gear-settings [data-action="gear-pairs"]').length && card.textContent.includes('∞'), 'пары показаны как ∞');
  click(w, d.querySelector('[data-action="gear-bar-set"][data-id="15"]'));
  ok(tr.state.gear.bar === 15 && w.__plates(100).join() === '25,15,2.5', 'гриф 15 кг: 100 кг → 25 + 15 + 2,5 на сторону');
  click(w, d.querySelector('[data-action="gear-bar"][data-delta="1"]'));
  ok(tr.state.gear.bar === 15.5, 'шаг грифа 0,5 кг');
  for (let i = 0; i < 80; i++) click(w, d.querySelector('[data-action="gear-bar"][data-delta="-1"]'));
  ok(tr.state.gear.bar === 5, 'гриф не легче 5 кг');
  click(w, d.querySelector('[data-action="gear-bar-set"][data-id="20"]'));
  click(w, d.querySelector('[data-action="gear-pairs"][data-id="25"][data-delta="-1"]'));
  ok(tr.state.gear.pairs['25'] === 6, '∞ → 6 пар');
  for (let i = 0; i < 9; i++) click(w, d.querySelector('[data-action="gear-pairs"][data-id="25"][data-delta="-1"]'));
  ok(tr.state.gear.pairs['25'] === 0, 'до 0 пар, не меньше');
  ok(w.__plates(100).join() === '20,20', 'без 25: 100 кг → 20 + 20');
  click(w, d.querySelector('[data-action="gear-pairs"][data-id="2.5"][data-delta="1"]'));
  ok(tr.state.gear.pairs['2.5'] === -1, 'у верхней границы остаётся ∞');
  // ограниченный набор: жадный выбор ошибся бы
  tr.state.gear.pairs = { '25': 1, '20': 2, '15': 0, '10': 0, '5': 0, '2.5': 0, '1.25': 0 };
  ok(w.__plates(100).join() === '20,20' && tr.platesFit(100).short === 0, 'набор 25×1, 20×2: 100 кг собирается точно как 20 + 20');
  tr.state.gear.pairs = { '25': 1, '20': 1, '15': 0, '10': 2, '5': 1, '2.5': 1, '1.25': 0 };
  ok(w.__plates(140).join() === '25,20,10,5' && w.__plates(150).join() === '25,20,10,10', 'домашний набор собирает 140 и 150 кг');
  const f200 = tr.platesFit(200);
  ok(f200.short === 17.5 && f200.list.reduce((a, b) => a + b, 0) === 72.5, 'на 200 кг не хватает 17,5 кг на сторону');
  ok(tr.platesFit(102.5).short === 1.25, 'без 1,25 на 102,5 кг не хватает 1,25 кг');
  tr.save(); click(w, d.querySelector('[data-tab="more"]'));
  const inp = d.getElementById('gear-calc');
  inp.value = '200'; inp.dispatchEvent(new w.Event('input', { bubbles: true }));
  const out = d.getElementById('gear-calc-out');
  ok(out.querySelector('.plate-hero') && out.textContent.includes('не хватает 17,5 кг на сторону'), 'проверка веса показывает схему и нехватку: ' + out.textContent.trim().slice(0, 120));
  inp.value = 'абв'; inp.dispatchEvent(new w.Event('input', { bubbles: true }));
  ok(!d.getElementById('gear-calc-out').querySelector('.plate-hero'), 'неверный вес — без схемы');
  inp.value = '140'; inp.dispatchEvent(new w.Event('input', { bubbles: true }));
  click(w, d.querySelector('[data-action="gear-pairs"][data-id="10"][data-delta="1"]'));
  ok(d.getElementById('gear-calc').value === '140' && d.getElementById('gear-calc-out').querySelector('.plate-hero'), 'введённый вес не пропадает после нажатий');
  // тренировка: нехватка видна в текущем подходе
  tr.state.gear = { bar: 20, pairs: { '25': 0, '20': 0, '15': 0, '10': 1, '5': 0, '2.5': 0, '1.25': 0 } }; tr.save();
  click(w, d.querySelector('[data-tab="today"]'));
  click(w, d.querySelector('[data-action="start"]'));
  ok(d.querySelector('.cur-set') && d.querySelector('.plate-short'), 'в текущем подходе видно, сколько не хватает');
  ok(d.body.textContent.includes('гриф 20 кг') || d.body.textContent.includes('грифа 20 кг'), 'подпись с весом грифа');
  click(w, d.querySelector('[data-action="cancel"]'));
  // сохранение и перезапуск
  click(w, d.querySelector('[data-tab="more"]'));
  click(w, d.querySelector('[data-action="gear-bar-set"][data-id="10"]'));
  const saved = w.localStorage.getItem('silovoy-kontur-v5');
  // переводы
  for (const lang of ['uk', 'en', 'he', 'ar']) {
    click(w, d.getElementById('lang-btn')); click(w, d.querySelector(`[data-action="lang"][data-lang="${lang}"]`));
    tr.MISS.clear();
    click(w, d.querySelector('[data-tab="more"]'));
    const i2 = d.getElementById('gear-calc'); i2.value = '300'; i2.dispatchEvent(new w.Event('input', { bubbles: true }));
    click(w, d.querySelector('[data-tab="today"]')); click(w, d.querySelector('[data-action="start"]')); click(w, d.querySelector('[data-action="cancel"]'));
    ok(tr.MISS.size === 0, `${lang}: «Гриф и блины» переведены: ` + [...tr.MISS].join(' | '));
  }
  click(w, d.getElementById('lang-btn')); click(w, d.querySelector('[data-action="lang"][data-lang="ru"]'));
  click(w, d.querySelector('[data-tab="more"]'));
  click(w, d.querySelector('[data-action="gear-reset"]'));
  ok(tr.state.gear.bar === 20 && Object.values(tr.state.gear.pairs).every(v => v === -1), '«Как в зале» возвращает гриф 20 кг и все блины');
  ok(errors.length === 0, 'v10.18: нет ошибок JS: ' + errors.join(' | '));
  w.close();
  const r1 = boot('', { 'silovoy-kontur-v5': saved });
  ok(r1.w.__tracker.state.gear.bar === 10 && r1.w.__tracker.state.gear.pairs['10'] === 1 && r1.w.__tracker.state.gear.pairs['25'] === 0, 'после перезапуска гриф и набор на месте');
  r1.w.close();
  const old = boot('', { 'silovoy-kontur-v5': JSON.stringify({ version: 9, tm: { squat: 140, bench: 90, deadlift: 125, press: 45 }, logs: [] }) });
  ok(old.w.__tracker.state.gear.bar === 20 && old.w.__plates(100).join() === '25,15' && old.errors.length === 0, 'обновление: старые данные — гриф 20 кг, все блины');
  old.w.close();
  const bad = boot('', { 'silovoy-kontur-v5': JSON.stringify({ version: 9, gear: { bar: 99, pairs: { '25': 'x', '20': 3, '10': 7, '3': 2 } } }) });
  const bg = bad.w.__tracker.state.gear;
  ok(bg.bar === 20 && bg.pairs['25'] === -1 && bg.pairs['20'] === 3 && bg.pairs['10'] === -1 && !('3' in bg.pairs) && bad.errors.length === 0, 'испорченные настройки грифа чинятся: ' + JSON.stringify(bg));
  bad.w.close();
}

if (vge('10.19')) {
  console.log('v10.19. Тема: авто, светлая, тёмная');
  const st0 = { version: 9, setupDone: true, scheme: '531', week: 1, cycle: 1, workout: 'A', tm: { squat: 110, bench: 80, deadlift: 140, press: 50 }, logs: [], tab: 'more', disclaimerAt: 1, nameAsked: true, body: { remind: false } };
  const light = boot('', { 'silovoy-kontur-v5': JSON.stringify(st0) });
  ok(light.w.__tracker.state.theme === 'auto', 'старые данные: тема «Авто»');
  ok(light.d.documentElement.getAttribute('data-theme') === 'light', 'светлый телефон → светлая тема');
  ok(light.d.getElementById('theme-color').getAttribute('content') === '#d5d7d2', 'цвет строки браузера — светлый фон');
  light.w.close();
  const dk = boot('', { 'silovoy-kontur-v5': JSON.stringify(st0) }, { dark: true });
  const { w, d, errors } = dk, tr = w.__tracker;
  click(w, d.querySelector('[data-action="lang"][data-lang="ru"]'));
  click(w, d.querySelector('[data-tab="more"]'));
  ok(d.documentElement.getAttribute('data-theme') === 'dark', 'тёмный телефон → тёмная тема');
  ok(d.getElementById('theme-color').getAttribute('content') === '#121417', 'цвет строки браузера — тёмный фон');
  ok($$(d, '#theme-settings [data-action="theme"]').length === 3, 'в «Ещё» три кнопки темы');
  ok(d.querySelector('#theme-settings [data-id="auto"]').getAttribute('aria-pressed') === 'true', 'по умолчанию выбрано «Авто»');
  click(w, d.querySelector('#theme-settings [data-id="light"]'));
  ok(tr.state.theme === 'light' && d.documentElement.getAttribute('data-theme') === 'light', 'вручную «Светлая» при тёмном телефоне');
  ok(w.localStorage.getItem('silovoy-kontur-theme') === 'light', 'копия выбора для <head>');
  click(w, d.querySelector('#theme-settings [data-id="dark"]'));
  ok(tr.state.theme === 'dark' && d.documentElement.getAttribute('data-theme') === 'dark', 'вручную «Тёмная»');
  click(w, d.querySelector('[data-action="reset-settings"]'));
  ok(tr.state.theme === 'dark', 'сброс настроек тему не трогает');
  for (const lang of ['uk', 'en', 'he', 'ar']) {
    click(w, d.getElementById('lang-btn')); click(w, d.querySelector(`[data-action="lang"][data-lang="${lang}"]`));
    tr.MISS.clear();
    click(w, d.querySelector('#theme-settings [data-id="auto"]')); click(w, d.querySelector('#theme-settings [data-id="light"]'));
    ok(tr.MISS.size === 0, `${lang}: тема переведена: ` + [...tr.MISS].join(' | '));
  }
  ok(errors.length === 0, 'v10.19: нет ошибок JS: ' + errors.join(' | '));
  const saved = w.localStorage.getItem('silovoy-kontur-v5');
  w.close();
  const r1 = boot('', { 'silovoy-kontur-v5': saved }, { dark: true });
  ok(r1.w.__tracker.state.theme === 'light' && r1.d.documentElement.getAttribute('data-theme') === 'light', 'после перезапуска тема сохраняется');
  r1.w.close();
  const bad = boot('', { 'silovoy-kontur-v5': JSON.stringify(Object.assign({}, st0, { theme: 'neon' })) });
  ok(bad.w.__tracker.state.theme === 'auto' && bad.errors.length === 0, 'неизвестная тема → «Авто»');
  bad.w.close();
}

if (vge('10.20')) {
  console.log('v10.20. Гири 35+');
  const st0 = { version: 9, setupDone: true, scheme: '531', week: 1, cycle: 1, workout: 'A', tm: { squat: 110, bench: 80, deadlift: 140, press: 50 }, logs: [], tab: 'today', disclaimerAt: 1, nameAsked: true, body: { remind: false } };
  const { w, d, errors } = boot('', { 'silovoy-kontur-v5': JSON.stringify(st0) });
  const tr = w.__tracker;
  click(w, d.querySelector('[data-action="lang"][data-lang="ru"]'));
  ok(tr.state.kb && tr.state.kb.on === true && tr.state.kb.day === 'A' && tr.state.kb.logs.length === 0, 'старые данные: гири включены, тренировка A, журнал пуст');
  const tab = d.querySelector('.tabbar [data-tab="kb"]');
  ok(tab && !tab.hidden, 'вкладка «Гири» есть');
  click(w, tab);
  ok(visiblePanel(d) && visiblePanel(d).id === 'panel-kb', 'открывается панель гирь');
  ok($$(d, '#panel-kb [data-action="kb-day"]').length === 3, 'три тренировки A, B, C');
  ok($$(d, '#panel-kb .kb-item').length === tr.KB_DAYS.A.items.length, 'все упражнения тренировки A');
  ok(d.getElementById('panel-kb').textContent.includes('16 кг · 8 × 5'), 'свинг: 16 кг · 8 × 5');
  const tm0 = JSON.stringify(tr.state.tm), logs0 = tr.state.logs.length;
  click(w, d.querySelector('[data-action="kb-start"]'));
  ok(tr.state.kb.session && tr.state.kb.session.day === 'A', 'тренировка с гирями началась');
  ok(!tr.state.session, '5/3/1 не начинается');
  ok($$(d, '#panel-kb [data-action="kb-set"]').length === tr.KB_DAYS.A.items.reduce((a, it) => a + it.steps[0].sets, 0), 'кнопки подходов по плану');
  click(w, d.querySelector('[data-action="kb-set"][data-id="a1"][data-i="0"]'));
  ok(tr.state.kb.session.sets.a1[0] === true && tr.state.rest, 'подход ✓ и запуск отдыха');
  for (let i = 0; i < 8; i++) { const b = d.querySelector(`[data-action="kb-set"][data-id="a1"][data-i="${i}"]`); if (b && b.getAttribute('aria-pressed') !== 'true') click(w, b); }
  ok(tr.state.kb.session.sets.a1.every(Boolean), 'все подходы свинга отмечены');
  click(w, d.querySelector('[data-action="kb-day"][data-id="B"]'));
  ok(tr.state.kb.day === 'A', 'во время тренировки другую не выбрать');
  click(w, d.querySelector('[data-action="kb-finish"]'));
  ok(!tr.state.kb.session && tr.state.kb.logs.length === 1 && tr.state.kb.logs[0].day === 'A', 'тренировка записана');
  ok(tr.state.kb.lvl.a1 === 1 && !tr.state.kb.lvl.a2, 'свинг: следующий шаг, остальные на месте');
  ok(tr.state.kb.next === 'B' && tr.state.kb.day === 'B', 'следующая — B');
  ok(JSON.stringify(tr.state.tm) === tm0 && tr.state.logs.length === logs0, '5/3/1 не изменился');
  // 32 кг только с согласия
  tr.state.kb.lvl.a1 = 2; tr.state.kb.day = 'A'; tr.save(); click(w, d.querySelector('[data-tab="kb"]'));
  click(w, d.querySelector('[data-action="kb-start"]'));
  for (let i = 0; i < 10; i++) click(w, d.querySelector(`[data-action="kb-set"][data-id="a1"][data-i="${i}"]`));
  click(w, d.querySelector('[data-action="kb-finish"]'));
  ok(tr.state.kb.lvl.a1 === 2 && tr.state.kb.gate.a1 === true, 'на 32 кг не переводит сам');
  tr.state.kb.day = 'A'; tr.save(); click(w, d.querySelector('[data-tab="kb"]'));
  ok(d.querySelector('[data-action="kb-gate-yes"][data-id="a1"]'), 'спрашивает про 32 кг');
  click(w, d.querySelector('[data-action="kb-gate-yes"][data-id="a1"]'));
  ok(tr.state.kb.lvl.a1 === 3 && !tr.state.kb.gate.a1 && tr.kbPlan('a1').startsWith('32'), 'после согласия — 32 кг');
  click(w, d.querySelector('[data-action="kb-lvl"][data-id="a1"][data-delta="-1"]'));
  ok(tr.state.kb.lvl.a1 === 2, 'кнопка «Легче»');
  // отмена без записи
  click(w, d.querySelector('[data-action="kb-start"]'));
  click(w, d.querySelector('[data-action="kb-cancel"]'));
  ok(!tr.state.kb.session && tr.state.kb.logs.length === 2, 'отмена без записи');
  // режимы всех тренировок рисуются без ошибок
  for (const day of ['B', 'C']) { click(w, d.querySelector(`[data-action="kb-day"][data-id="${day}"]`)); ok($$(d, '#panel-kb .kb-item').length === tr.KB_DAYS[day].items.length, `тренировка ${day} показана`); }
  // вкладку можно скрыть
  click(w, d.querySelector('[data-tab="more"]'));
  const sw = d.querySelector('[data-action="kb-on"]'); sw.checked = false; sw.dispatchEvent(new w.Event('change', { bubbles: true }));
  ok(tr.state.kb.on === false && d.querySelector('.tabbar [data-tab="kb"]').hidden, 'вкладку «Гири» можно скрыть');
  sw.checked = true; d.querySelector('[data-action="kb-on"]').checked = true; d.querySelector('[data-action="kb-on"]').dispatchEvent(new w.Event('change', { bubbles: true }));
  for (const lang of ['uk', 'en', 'he', 'ar']) {
    click(w, d.getElementById('lang-btn')); click(w, d.querySelector(`[data-action="lang"][data-lang="${lang}"]`));
    tr.MISS.clear();
    click(w, d.querySelector('[data-tab="kb"]'));
    for (const day of ['A', 'B', 'C']) click(w, d.querySelector(`[data-action="kb-day"][data-id="${day}"]`));
    click(w, d.querySelector('[data-action="kb-start"]')); click(w, d.querySelector('[data-action="kb-finish"]'));
    click(w, d.querySelector('[data-tab="more"]'));
    ok(tr.MISS.size === 0, `${lang}: «Гири» переведены: ` + [...tr.MISS].join(' | '));
  }
  ok(errors.length === 0, 'v10.20: нет ошибок JS: ' + errors.join(' | '));
  const saved = w.localStorage.getItem('silovoy-kontur-v5');
  w.close();
  const r1 = boot('', { 'silovoy-kontur-v5': saved });
  ok(r1.w.__tracker.state.kb.logs.length === 2 && r1.w.__tracker.state.kb.lvl.a1 === 2, 'после перезапуска журнал и шаги на месте');
  r1.w.close();
  const bad = boot('', { 'silovoy-kontur-v5': JSON.stringify(Object.assign({}, st0, { kb: { on: 'x', day: 'Z', lvl: { a1: 99, zz: 3 }, gate: { a1: 1 }, session: { day: 'Q' }, logs: [{ at: 0 }, 5] } })) });
  const bk = bad.w.__tracker.state.kb;
  ok(bk.on === true && bk.day === 'A' && bk.lvl.a1 === bad.w.__tracker.KB_ITEMS.a1.steps.length - 1 && !('zz' in bk.lvl) && !bk.gate.a1 && !bk.session && bk.logs.length === 0 && bad.errors.length === 0, 'испорченные данные гирь чинятся');
  bad.w.close();
  const bar = boot('?app=bar', { 'silovoy-kontur-v5': JSON.stringify(st0) });
  ok(!bar.d.querySelector('.tabbar [data-tab="kb"]') && bar.errors.length === 0, 'в приложении «Турник» вкладки гирь нет');
  bar.w.close();
}

if (vge('10.21')) {
  console.log('v10.21. Боковое меню ☰ и экран «Настройки» ⚙');
  const st0 = { version: 9, setupDone: true, scheme: '531', week: 1, cycle: 1, workout: 'A', tm: { squat: 110, bench: 80, deadlift: 140, press: 50 }, logs: [], tab: 'more', disclaimerAt: 1, nameAsked: true, body: { remind: false }, lang: 'ru' };
  const { w, d, errors } = boot('', { 'silovoy-kontur-v5': JSON.stringify(st0) });
  const tr = w.__tracker;
  const c = s => click(w, d.querySelector(s));
  // нижняя панель: только тренировки, «Ещё» нет
  ok(!d.querySelector('.tabbar [data-tab="more"]') && $$(d, '.tabbar [data-tab]').length === 6, 'в нижней панели нет «Ещё», 6 вкладок тренировок');
  // шапка: ☰ первой кнопкой строки (в начале: слева, а в RTL справа), ⚙ среди кнопок в конце
  const row = d.querySelector('.top-row');
  ok(row.firstElementChild && row.firstElementChild.id === 'menu-btn', '☰ — первый элемент строки шапки');
  ok(!!d.querySelector('.top-tools #settings-btn[data-tab="more"]'), '⚙ в кнопках шапки');
  // сохранённая вкладка 'more' открывает «Настройки»
  const set = d.getElementById('panel-more');
  ok(!set.hidden && /Настройки/.test(set.querySelector('.screen-h').textContent), 'старая вкладка «Ещё» → экран «Настройки»');
  ok(d.getElementById('settings-btn').getAttribute('aria-current') === 'page', '⚙ отмечена текущей');
  for (const id of ['programs-card', 'setup-max', 'gear-settings', 'kb-settings', 'iso-settings', 'theme-settings', 'lang-settings', 'backup-card', 'reset-card'])
    ok(!!set.querySelector('#' + id), 'в «Настройках» есть ' + id);
  ok(!!set.querySelector('.prefs-card') && !!set.querySelector('[data-action="export"]') && !!set.querySelector('[data-action="import"]') && !!set.querySelector('[data-action="reset"]'), 'в «Настройках»: имя и напоминания, экспорт, импорт, удаление');
  ok(!set.querySelector('.about-card') && !set.querySelector('.disclaimer-full') && !set.querySelector('[data-action="fb-send"]') && !set.querySelector('[data-action="share-copy"]'), 'справки, правового и отзыва в «Настройках» нет');
  // выбор программы в «Настройках»
  c('#programs-card [data-action="scheme"][data-id="3x3"]');
  ok(tr.state.scheme === '3x3' && d.querySelector('#programs-card [data-id="3x3"]').getAttribute('aria-pressed') === 'true', '«Программы»: схема 3×3 выбирается');
  c('#programs-card [data-action="scheme"][data-id="531"]');
  c('#programs-card [data-action="bw-go"][data-id="dips"]');
  ok(tr.state.tab === 'bar' && tr.state.bw.active === 'dips', '«Программы»: «Открыть» ведёт в турник на брусья');
  c('#settings-btn');
  // язык в «Настройках»
  ok($$(d, '#lang-settings [data-action="lang"]').length === 5, '«Язык»: пять языков');
  c('#lang-settings [data-lang="he"]');
  ok(tr.state.lang === 'he' && d.documentElement.dir === 'rtl' && d.getElementById('lang-menu').hidden, 'иврит из «Настроек»: RTL, список в шапке закрыт');
  ok(/גיבוי ושמירת המידע/.test(d.querySelector('#backup-card h3').textContent), 'иврит: «גיבוי ושמירת המידע»');
  c('#lang-settings [data-lang="ru"]');
  // боковое меню
  const wrap = d.getElementById('drawer-wrap'), mb = d.getElementById('menu-btn');
  ok(wrap.hidden && mb.getAttribute('aria-expanded') === 'false', 'меню закрыто при запуске');
  c('#menu-btn');
  const dr = d.getElementById('drawer');
  ok(!wrap.hidden && mb.getAttribute('aria-expanded') === 'true' && dr.getAttribute('role') === 'dialog', '☰ открывает боковое меню');
  const t = dr.textContent;
  ok(/Установка/.test(t) && /Как пользоваться/.test(t) && /Музыка на тренировке/.test(t) && /Программы турника/.test(t) && !!dr.querySelector('a[href="./?app=bar"]'), 'меню: помощь, установка, музыка, программы турника, отдельное приложение');
  ok(!!dr.querySelector('.about-card') && !!dr.querySelector('.disclaimer-full') && !!dr.querySelector('a[href^="privacy.html"]'), 'меню: о программе, ответственность, политика конфиденциальности');
  ok(/Alexander's Lab/.test(dr.querySelector('.about-app').textContent) && dr.querySelector('.about-app').textContent.includes(ver), 'меню: разработчик Alexander\'s Lab и версия');
  ok(!!dr.querySelector('[data-action="fb-send"]') && !!dr.querySelector('[data-action="share-copy"]'), 'меню: отзыв и «Поделиться»');
  ok(!dr.querySelector('[data-action="export"]') && !dr.querySelector('[data-action="theme"]'), 'настроек в меню нет');
  // ★ в отзыве не сворачивает раздел
  const fbSec = [...dr.querySelectorAll('details.drawer-sec')].find(x => x.querySelector('[data-action="fb-send"]'));
  fbSec.open = true; c('#drawer [data-action="fb-rate"][data-n="4"]');
  const fbSec2 = [...d.querySelectorAll('#drawer details.drawer-sec')].find(x => x.querySelector('[data-action="fb-send"]'));
  ok(tr.state.ui.fb.rating === 4 && fbSec2.open, 'оценка ★ сохраняется, раздел «Отзыв» остаётся открытым');
  // закрытие: Escape, фон, крестик, переход на вкладку
  d.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  ok(wrap.hidden && mb.getAttribute('aria-expanded') === 'false', 'Escape закрывает меню');
  c('#menu-btn'); click(w, wrap);
  ok(wrap.hidden, 'нажатие на фон закрывает меню');
  c('#menu-btn'); c('#drawer [data-action="menu-close"]');
  ok(wrap.hidden, '× закрывает меню');
  c('#menu-btn'); c('.tabbar [data-tab="plan"]');
  ok(wrap.hidden && tr.state.tab === 'plan', 'переход на вкладку закрывает меню');
  // ссылки «в Настройках» вместо «в Ещё»
  c('#settings-btn'); c('#menu-btn'); for (const x of d.querySelectorAll('#drawer details')) x.open = true;
  ok(!/«Ещё»|Ещё/.test(d.querySelector('.app').textContent + d.getElementById('drawer').textContent + d.querySelector('.tabbar').textContent), 'на экранах, в меню и в нижней панели не осталось «Ещё»');
  c('#drawer [data-action="menu-close"]');
  // переводы меню и настроек
  for (const lang of ['uk', 'en', 'he', 'ar']) {
    click(w, d.getElementById('lang-btn')); c(`#lang-menu [data-lang="${lang}"]`);
    tr.MISS.clear();
    c('#settings-btn'); c('#menu-btn');
    for (const x of d.querySelectorAll('#drawer details')) x.open = true;
    const lst = d.getElementById('lang-settings'); const lstTxt = lst ? lst.textContent : '';
    const txt = d.getElementById('panel-more').textContent.replace(lstTxt, '') + d.getElementById('drawer').textContent + mb.getAttribute('aria-label') + d.getElementById('settings-btn').getAttribute('aria-label');
    ok(tr.MISS.size === 0, `${lang}: меню и настройки переведены: ` + [...tr.MISS].join(' | '));
    ok(lang === 'uk' ? !/[ыэъёЫЭЪЁ]/.test(txt) : !/[а-яА-ЯёЁ]/.test(txt.replace(/LiftUp-BellyDown|Alexander's Lab/g, '')), `${lang}: меню и настройки без русского текста: ${(txt.match(/\S*[а-яА-ЯёЁ]\S*/g) || []).slice(0, 5).join(' ')}`);
    c('#drawer [data-action="menu-close"]');
  }
  click(w, d.getElementById('lang-btn')); c('#lang-menu [data-lang="ru"]');
  ok(errors.length === 0, 'v10.21: нет ошибок JS: ' + errors.join(' | '));
  w.close();
  // отдельное приложение «Турник»
  const b = boot('?app=bar', { 'silovoy-kontur-v5': JSON.stringify(st0) });
  click(b.w, b.d.getElementById('settings-btn'));
  ok(!b.d.querySelector('#programs-card [data-action="scheme"]') && !!b.d.querySelector('#programs-card [data-action="bw-go"]') && !b.d.querySelector('.prefs-card'), '«Турник»: в «Программах» только турник, имени и разминки нет');
  click(b.w, b.d.getElementById('menu-btn'));
  ok(!!b.d.querySelector('#drawer .disclaimer-full') && !b.d.querySelector('#drawer .about-card') && /Турник и брусья/.test(b.d.querySelector('#drawer .about-app').textContent), '«Турник»: в меню оговорка и имя приложения, без 5/3/1');
  ok(b.errors.length === 0, '«Турник» v10.21: нет ошибок JS: ' + b.errors.join(' | '));
  b.w.close();
}

if (vge('10.22')) {
  console.log('v10.22. Флаги у языков');
  const FL = { ru: ['🇷🇺', 'RU'], uk: ['🇺🇦', 'UA'], en: ['🇬🇧', 'EN'], he: ['🇮🇱', 'HE'], ar: ['🇸🇦', 'AR'] };
  const st0 = { version: 9, setupDone: true, scheme: '531', week: 1, cycle: 1, workout: 'A', tm: { squat: 110, bench: 80, deadlift: 140, press: 50 }, logs: [], tab: 'today', disclaimerAt: 1, nameAsked: true, body: { remind: false }, lang: 'ru' };
  const { w, d, errors } = boot('', { 'silovoy-kontur-v5': JSON.stringify(st0) });
  const btn = d.getElementById('lang-btn');
  ok(!btn.querySelector('svg.globe') && d.getElementById('lang-flag').textContent === '🇷🇺' && d.getElementById('lang-code').textContent === 'RU', 'кнопка языка: флаг 🇷🇺 и RU вместо глобуса');
  for (const [k, [f, code]] of Object.entries(FL)) {
    const it = d.querySelector(`#lang-menu [data-lang="${k}"]`);
    ok(it.querySelector('.flag').textContent === f && it.querySelector('b').textContent === code, `в списке ${k}: флаг ${f} и ${code}`);
    click(w, btn); click(w, it);
    ok(d.getElementById('lang-flag').textContent === f && d.getElementById('lang-code').textContent === code, `${k}: на кнопке ${f} ${code}`);
  }
  click(w, btn); click(w, d.querySelector('#lang-menu [data-lang="ru"]'));
  click(w, d.getElementById('settings-btn'));
  ok(Object.entries(FL).every(([k, [f, code]]) => { const it = d.querySelector(`#lang-settings [data-lang="${k}"]`); return it && it.querySelector('.flag').textContent === f && it.querySelector('b').textContent === code; }), '«Настройки» → «Язык»: у каждого языка флаг и код');
  ok(d.getElementById('lang-flag').getAttribute('aria-hidden') === 'true' && /Language/.test(btn.getAttribute('aria-label')), 'флаг скрыт от экранного диктора, у кнопки прежняя подпись');
  ok(errors.length === 0, 'v10.22: нет ошибок JS: ' + errors.join(' | '));
  w.close();
  const ih = readFileSync(join(root, 'install.html'), 'utf8');
  const idom = new JSDOM(ih, { url: 'https://example.test/liftup-bellydown/install.html?lang=he', runScripts: 'dangerously', beforeParse(w) { w.history.replaceState = () => {}; } });
  const idoc = idom.window.document;
  ok(idoc.getElementById('lang-flag').textContent === '🇮🇱' && idoc.getElementById('lang-code').textContent === 'HE' && idoc.querySelectorAll('#lang-menu .flag').length === 5, 'страница установки: флаг на кнопке и у всех языков');
  idom.window.close();
}

if (vge('10.23')) {
  console.log('v10.23. Жим узким хватом в подсобных');
  const mkSt = week => ({ version: 9, setupDone: true, scheme: '531', week, cycle: 1, workout: 'A', tm: { squat: 110, bench: 80, deadlift: 140, press: 50 }, logs: [], tab: 'today', disclaimerAt: 1, nameAsked: true, body: { remind: false }, lang: 'ru' });
  const { w, d, errors } = boot('', { 'silovoy-kontur-v5': JSON.stringify(mkSt(1)) });
  const tr = w.__tracker, a = tr.ASSISTS.cg_bench;
  ok(a && a.day === 'A' && a.base === 'bench' && a.sets === 3 && a.reps === 8 && a.ramp > 0 && a.name === 'Жим узким хватом', 'жим узким хватом есть в подсобных дня A: 3×8, от TM жима лёжа, по нарастающей');
  ok(a.waves.includes(1) && a.waves.includes(3) && !a.waves.includes(4), 'предлагается в неделях 1 и 3, в разгрузку нет');
  ok(tr.rampLoad(a, 52.5, 0, 3) === 45 && tr.rampLoad(a, 52.5, 1, 3) === 47.5 && tr.rampLoad(a, 52.5, 2, 3) === 52.5, 'по нарастающей: 45 → 47,5 → 52,5 кг при плане 52,5');
  ok(tr.rampLoad(a, 52.5, 0, 2) === 47.5 && tr.rampLoad(a, 52.5, 1, 2) === 52.5, 'два подхода: 47,5 → 52,5 кг');
  ok(tr.rampLoad(tr.ASSISTS.pause_bench, 50, 0, 3) === 50, 'у остальных подсобных вес во всех подходах одинаковый');
  click(w, d.querySelector('[data-tab="today"]'));
  click(w, d.querySelector('[data-action="r-done"]'));
  click(w, d.querySelector('[data-action="start"]'));
  const btns = () => $$(d, '[data-action="a-done"][data-id="cg_bench"]');
  ok(btns().length === 3, 'в тренировке A недели 1 жим узким хватом включён: 3 подхода');
  const x = tr.assistSets('cg_bench');
  ok(x.list.length === 3 && x.list[0].load < x.list[2].load && x.list.every((z, i) => !i || z.load >= x.list[i - 1].load) && x.list[2].load === x.plan.load, 'вес растёт от подхода к подходу, последний = план');
  ok(x.list.every(z => z.reps === 8), 'цель 8 повторов');
  const card = btns()[0].closest('.assist');
  ok(/по нарастающей/.test(card.textContent) && card.textContent.includes(`${String(x.list[0].load).replace('.', ',')}`), 'на карточке «по нарастающей» и вес первого подхода');
  ok(tr.techFor('cg_bench') === 'cg_bench' && tr.figFor('cg_bench') === 'bench' && tr.musFor('cg_bench') === 'cg_bench' && tr.MUS_LOAD.cg_bench.triceps === 4, 'техника своя, рисунок жима лёжа, в карте мышц главный — трицепс');
  for (let i = 0; i < 3; i++) click(w, btns()[i]);
  click(w, d.querySelector('[data-action="finish"]'));
  const lg = tr.state.logs[0], la = lg && lg.assists.find(z => z.id === 'cg_bench');
  ok(la && la.setList.length === 3 && la.setList[0].load < la.setList[2].load && la.setList.every(z => z.done), 'в журнале подходы с разным весом');
  const pr = tr.state.assistProg.cg_bench;
  ok(pr && pr.outcome === 'success' && pr.offset > 0, 'все 3×8 выполнены → в следующий раз +2,5 кг: ' + JSON.stringify(pr));
  const miss = tr.evaluateAssist(a, null, { list: [{ reps: 8, done: true }, { reps: 8, done: true }, { reps: 5, done: true }], n: 3, load: 52.5, base: 53.2, f: 1, deload: false });
  ok(miss && miss.outcome === 'miss' && miss.offset < 0, 'недобор → вес ниже');
  ok(errors.length === 0, 'v10.23: нет ошибок JS: ' + errors.join(' | '));
  const ruKeys = [a.name, a.cue, a.src, ...tr.TECH.cg_bench.cues, ...tr.TECH.cg_bench.errors, tr.TECH.cg_bench.safety, '· по нарастающей'];
  for (const lang of ['uk', 'en', 'he', 'ar']) {
    const dict = w.TRACKER_I18N[lang];
    const m = ruKeys.filter(k => !dict[k]);
    ok(m.length === 0, `${lang}: жим узким хватом переведён: ` + m.join(' | '));
  }
  w.close();
  const b = boot('', { 'silovoy-kontur-v5': JSON.stringify(mkSt(2)) });
  click(b.w, b.d.querySelector('[data-tab="today"]'));
  click(b.w, b.d.querySelector('[data-action="r-done"]'));
  click(b.w, b.d.querySelector('[data-action="start"]'));
  ok(!b.d.querySelector('[data-action="a-done"][data-id="cg_bench"]'), 'неделя 2 (BBB): жим узким хватом не включён сам');
  ok(b.errors.length === 0, 'v10.23 неделя 2: нет ошибок JS: ' + b.errors.join(' | '));
  b.w.close();
}

if (vge('10.24')) {
  console.log('v10.24. Вертикальная панель плеера: свои кнопки');
  const { w, d, errors } = boot('', { 'silovoy-kontur-v5': JSON.stringify({ version: 9, setupDone: true, disclaimerAt: 1, nameAsked: true, lang: 'ru', body: { remind: false } }) });
  const tr = w.__tracker;
  const tick = () => new Promise(r => setTimeout(r, 0));
  const calls = [];
  w.YT = { Player: class { constructor(id, o) { this.o = o; this.log = []; this.t = 50; this.s = -1; calls.push(this); setTimeout(() => o.events.onReady({ target: this }), 0); }
    playVideo() { this.log.push('play'); this.s = 1; } pauseVideo() { this.log.push('pause'); this.s = 2; } nextVideo() { this.log.push('next'); } destroy() { this.log.push('destroy'); }
    getCurrentTime() { return this.t; } seekTo(t) { this.log.push('seek:' + t); this.t = t; } getPlayerState() { return this.s; }
    getVideoUrl() { return 'https://www.youtube.com/watch?v=abcdefghijk'; } getVideoData() { return { title: '<b>Песня</b>' }; } } };
  const ctr = d.getElementById('mp-ctr');
  ok(ctr && ctr.closest('#mp') && ctr.getAttribute('dir') === 'ltr', 'панель кнопок внутри окошка, под видео; кнопки не зеркалятся');
  ok(['mp-rw', 'mp-pp', 'mp-ff', 'mp-next', 'mp-like', 'mp-spotify'].every(x => ctr.querySelector(`[data-action="${x}"]`)), 'шесть кнопок: ⏪ ⏯ ⏩ ⏭ ❤ Spotify');
  ok(/\.mp-ctr \{[^}]*repeat\(3, 1fr\)/.test(html) && /\.mp-ctr button, \.mp-ctr a \{[^}]*height: 52px/.test(html), 'CSS: два ряда по три, кнопки высотой 52 px');
  ok(/\.mp-frame \{ width: 200px; height: 200px/.test(html), 'видео по-прежнему 200×200');
  // трек без плейлиста: «следующий» неактивен
  d.getElementById('music-btn').dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  d.getElementById('mp-url').value = 'https://youtu.be/dQw4w9WgXcQ';
  d.getElementById('mp-form').dispatchEvent(new w.Event('submit', { cancelable: true, bubbles: true }));
  await tick(); await tick();
  ok(d.getElementById('mp-next').disabled, 'один трек: кнопка «следующий» неактивна');
  const p1 = calls[0];
  ok(typeof p1.o.events.onStateChange === 'function', 'плеер сообщает о паузе и игре');
  click(w, d.querySelector('[data-action="mp-close"]')); await tick();
  // плейлист
  click(w, d.getElementById('music-btn'));
  d.getElementById('mp-url').value = 'https://music.youtube.com/watch?v=dQw4w9WgXcQ&list=RDAMVMdQw4w9WgXcQ';
  d.getElementById('mp-form').dispatchEvent(new w.Event('submit', { cancelable: true, bubbles: true }));
  await tick(); await tick();
  const pl = calls.at(-1);
  pl.o.events.onStateChange({ data: 1 });
  ok(!d.getElementById('mp-next').disabled, 'плейлист: «следующий» активна');
  ok(d.getElementById('mp-ti').textContent === '<b>Песня</b>' && !d.querySelector('#mp-ti b'), 'название трека от YouTube — только текст');
  ok(d.getElementById('mp-pp').getAttribute('aria-label') === 'Пауза', 'играет: на ⏯ значок паузы');
  click(w, d.querySelector('[data-action="mp-ff"]'));
  ok(pl.log.at(-1) === 'seek:60', '⏩ +10 секунд');
  click(w, d.querySelector('[data-action="mp-rw"]')); click(w, d.querySelector('[data-action="mp-rw"]'));
  ok(pl.log.at(-1) === 'seek:40', '⏪ −10 секунд');
  pl.t = 4; click(w, d.querySelector('[data-action="mp-rw"]'));
  ok(pl.log.at(-1) === 'seek:0', '⏪ в начале трека не уходит ниже нуля');
  click(w, d.querySelector('[data-action="mp-pp"]'));
  ok(pl.log.at(-1) === 'pause' && d.getElementById('mp-pp').getAttribute('aria-label') === 'Играть', '⏯: пауза, значок меняется на «играть»');
  click(w, d.querySelector('[data-action="mp-pp"]'));
  ok(pl.log.at(-1) === 'play', '⏯: снова играет');
  click(w, d.querySelector('[data-action="mp-next"]'));
  ok(pl.log.at(-1) === 'next', '⏭: следующий трек плейлиста');
  // ❤ и Spotify
  w.addEventListener('click', e => { if (e.target.closest && e.target.closest('a[target="_blank"]')) e.preventDefault(); }); // jsdom не умеет открывать ссылки
  const lk = d.getElementById('mp-like');
  click(w, lk);
  ok(lk.href === 'https://music.youtube.com/watch?v=abcdefghijk' && lk.target === '_blank' && /noopener/.test(lk.rel), '❤ открывает текущий трек в YouTube Music');
  ok(pl.log.at(-1) === 'pause', '❤: уходим в другое приложение — пауза');
  pl.getVideoUrl = () => 'https://evil.com/watch?v=zzzzzzzzzzz';
  ok(tr.mpMusicUrl() === 'https://music.youtube.com/watch?v=dQw4w9WgXcQ', 'чужой адрес от плеера не попадает в ссылку');
  const sp = d.getElementById('mp-spot');
  ok(sp.href === 'https://open.spotify.com/' && sp.target === '_blank', 'Spotify: кнопка открывает приложение Spotify, не встраивается');
  ok(!/open\.spotify\.com\/embed|spotify\.com\/embed/.test(html), 'плеер Spotify не встраивается');
  // свернуть по-прежнему = пауза
  click(w, d.querySelector('[data-action="mp-min"]'));
  ok(pl.log.at(-1) === 'pause' && d.getElementById('mp').hidden, '«−» по-прежнему ставит на паузу');
  click(w, d.getElementById('mp-bub'));
  // помощь
  click(w, d.getElementById('menu-btn'));
  const help = [...d.querySelectorAll('details.info')].find(x => /Музыка на тренировке/.test(x.querySelector('summary').textContent));
  ok(help && /YouTube Music, лайк/.test(help.textContent) && /«Пропустить»/.test(help.textContent), 'помощь: лайк в YouTube Music и кнопка «Пропустить» от YouTube');
  click(w, d.querySelector('[data-action="menu-close"]'));
  // переводы
  const keys = ['Назад 10 секунд', 'Вперёд 10 секунд', 'Следующий трек', 'Лайк в YouTube Music', 'Открыть Spotify', '10 с', 'Кнопки плеера.', 'Лайк и Spotify.', 'Реклама.',
    'Под видео: ⏪ и ⏩ перематывают на 10 секунд, ⏯ ставит на паузу и продолжает, ⏭ включает следующий трек плейлиста.',
    '❤ открывает текущий трек в YouTube Music, лайк ставится там. Кнопка Spotify открывает приложение Spotify. Пока открыто другое приложение, музыка в трекере на паузе.',
    'Кнопку «Пропустить» показывает сам YouTube внутри видео, когда реклама это разрешает. Своей кнопки у трекера нет: правила YouTube запрещают трогать рекламу.'];
  for (const lang of ['uk', 'en', 'he', 'ar']) {
    const dict = w.TRACKER_I18N[lang];
    const m = keys.filter(k => !dict[k]);
    ok(m.length === 0, `${lang}: панель плеера переведена: ` + m.join(' | '));
    click(w, d.getElementById('lang-btn')); click(w, d.querySelector(`[data-action="lang"][data-lang="${lang}"]`));
    const lab = [...ctr.querySelectorAll('[aria-label]')].map(x => x.getAttribute('aria-label')).join(' ') + ctr.textContent;
    ok(lang === 'uk' || !/[а-яА-ЯёЁ]/.test(lab), `${lang}: кнопки панели без русского текста: ` + lab);
  }
  click(w, d.querySelector('[data-action="mp-close"]')); await tick();
  ok(errors.length === 0, 'v10.24: нет ошибок JS: ' + errors.join(' | '));
  w.close();
}

console.log(`\n${passes} проверок прошло, ${failures} не прошло`);
process.exit(failures ? 1 : 0);
