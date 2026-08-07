#!/usr/bin/env node
/**
 * Прогон интерфейса тренажёра в headless-DOM.
 *
 * В отличие от dev/check.mjs (там проверяется только движок), здесь
 * index.html целиком загружается в jsdom: рендер панелей, ввод команд
 * в терминал, автодополнение, дифф, зачёт заданий, i18n, localStorage.
 *
 * jsdom не входит в проект (тренажёр — один файл без сборки), поэтому:
 *   npm i --no-save jsdom && node dev/ui-check.mjs
 */
let JSDOM;
try {
  ({ JSDOM } = await import('jsdom'));
} catch (e) {
  console.error('нужен jsdom:  npm i --no-save jsdom && node dev/ui-check.mjs');
  process.exit(2);
}
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const html = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'index.html'), 'utf8');

const errors = [];
const dom = new JSDOM(html, {
  runScripts: 'dangerously',
  url: 'http://localhost/',
  pretendToBeVisual: true,
  beforeParse(w) {
    w.addEventListener('error', (e) => errors.push('window error: ' + (e.error?.stack || e.message)));
    const oe = w.console.error;
    w.console.error = (...a) => { errors.push('console.error: ' + a.join(' ')); oe(...a); };
  },
});
const w = dom.window, d = w.document;
await new Promise((r) => w.addEventListener('load', r));
await new Promise((r) => setTimeout(r, 100));

const fail = [], ok = [];
const chk = (name, cond, extra) => (cond ? ok : fail).push(name + (cond ? '' : '  → ' + String(extra ?? '')));
const txt = (sel) => d.querySelector(sel).textContent;

// язык фиксируем в RU, чтобы проверки были детерминированы
d.querySelector('#lang-seg').children[0].click();

chk('нет ошибок при загрузке', errors.length === 0, errors.join('\n'));
chk('IPT загружен', !!w.IPT);
chk('терминал отрисован', txt('#term').length > 50);
chk('поле ввода есть', !!d.querySelector('#cmd'));
chk('таблица состояния непустая', !!d.querySelector('#state-body table'));
chk('шесть вкладок состояния', d.querySelectorAll('#state-tabs button').length === 6);
chk('панель урока заполнена', txt('#lesson-body').length > 300);
chk('в уроке 1 пять заданий', d.querySelectorAll('#lesson-body .task').length === 5);
chk('шпаргалка отрисована', d.querySelectorAll('#cheat-body .cs-row').length > 60,
  d.querySelectorAll('#cheat-body .cs-row').length);
chk('9 стендов в селекторе', d.querySelectorAll('#scenario-sel option').length === 9);
chk('12 уроков в селекторе', d.querySelectorAll('#lesson-sel option').length === 12);

function type(s) {
  const i = d.querySelector('#cmd');
  i.value = s;
  i.dispatchEvent(new w.Event('input', { bubbles: true }));
}
function press(key) {
  d.querySelector('#cmd').dispatchEvent(new w.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
}
const run = (s) => { type(s); press('Enter'); };

/* ── живой разбор ── */
type('ip addr add 192.168.1.10/24 dev eth0');
const bd = txt('#bd-body');
chk('разбор помечает объект и действие', /объект/.test(bd) && /действие/.test(bd), bd.slice(0, 160));
chk('разбор раскрывает сокращение addr→address', /= address/.test(bd), bd.slice(0, 200));
chk('разбор поясняет префикс', /сеть 192\.168\.1\.0\/24 — префикс 24/.test(bd), bd.slice(0, 400));
chk('разбор строит 6 чипов', d.querySelectorAll('#bd-body .bd-tok').length === 6,
  d.querySelectorAll('#bd-body .bd-tok').length);
type('ip l s eth0 up');
chk('разбор раскрывает ловушку ip l s → set', /= set/.test(txt('#bd-body')), txt('#bd-body').slice(0, 200));

/* ── дифф ── */
run('ip link set eth0 down');
let diff = txt('#diff-body');
chk('дифф: выключение', /выключено/.test(diff), diff.slice(0, 200));
chk('дифф: флаги со знаками', /[+−]LOWER_UP/.test(diff), diff.slice(0, 300));
chk('дифф: пометка производных изменений', d.querySelectorAll('#diff-body .why').length > 0);
chk('дифф: снятые маршруты объяснены', /устройство выключено/.test(diff), diff.slice(0, 500));

run('ip link set eth0 up');
run('ip addr add 10.9.9.9/24 dev eth0');
diff = txt('#diff-body');
chk('дифф: connected-маршрут объяснён', /connected-маршрут заведён ядром/.test(diff), diff.slice(0, 400));

/* ── панель состояния ── */
d.querySelectorAll('#state-tabs button')[1].click();
chk('вкладка «Адреса» показывает новый адрес', txt('#state-body').includes('10.9.9.9/24'));
chk('добавленные строки подсвечены зелёным', d.querySelectorAll('#state-body tr.flash-add').length > 0,
  d.querySelectorAll('#state-body tr.flash-add').length);
d.querySelectorAll('#state-tabs button')[2].click();
chk('вкладка «Маршруты»', txt('#state-body').includes('10.9.9.0/24'));
d.querySelectorAll('#state-tabs button')[0].click();

/* ── легаси и подсказки ── */
run('ifconfig');
chk('легаси печатает современный эквивалент', /Современный эквивалент/.test(txt('#term')));
run('ip a a 1.2.3.4 netmask 255.255.255.0 dev eth0');
chk('подсказка про netmask', /маска задаётся/.test(txt('#term')));
run('ping -c 1 10.9.9.77');
chk('подсказка про ARP при недоступном соседе', /не отвечает на ARP/.test(txt('#term')));

/* ── автодополнение и история ── */
type('ip ro'); press('Tab');
chk('Tab дополняет объект', d.querySelector('#cmd').value === 'ip route ', JSON.stringify(d.querySelector('#cmd').value));
type('ip link set et'); press('Tab');
chk('Tab дополняет имя устройства', d.querySelector('#cmd').value === 'ip link set eth0 ',
  JSON.stringify(d.querySelector('#cmd').value));
type(''); press('ArrowUp');
chk('↑ достаёт последнюю команду', d.querySelector('#cmd').value.length > 0, d.querySelector('#cmd').value);
type('');

/* ── проверка заданий урока 1 ── */
['ip -br link', 'ip -4 addr', 'ip a s eth0', 'ip -j link', 'ip link show'].forEach(run);
chk('все 5 заданий урока 1 засчитаны', d.querySelectorAll('#lesson-body .task.done').length === 5,
  d.querySelectorAll('#lesson-body .task.done').length);
chk('счётчик прогресса 5/5', txt('#les-counter') === '5/5', txt('#les-counter'));

/* ── i18n ── */
d.querySelector('#lang-seg').children[1].click();
chk('EN: заголовок панели', d.querySelector('[data-i18n="ui.state"]').textContent === 'Network state');
chk('EN: теория урока', /Anatomy of the ip command/.test(txt('#lesson-body')));
chk('EN: шпаргалка', /net-tools \(legacy\)/.test(txt('#cheat-body')));
chk('EN: разбор команды', (type('ip route add default via 1.2.3.4'), /object/.test(txt('#bd-body'))));
d.querySelector('#lang-seg').children[0].click();
chk('RU вернулся', /Анатомия команды ip/.test(txt('#lesson-body')));
type('');

/* ── тема ── */
d.querySelector('#btn-theme').click();
chk('тема light', d.documentElement.dataset.theme === 'light');
d.querySelector('#btn-theme').click();
chk('тема dark', d.documentElement.dataset.theme === 'dark');

/* ── шпаргалка ── */
d.querySelector('#btn-cheat').click();
chk('шпаргалка открылась', d.querySelector('#cheat').classList.contains('on'));
const se = d.querySelector('#cheat-search');
se.value = 'blackhole';
se.dispatchEvent(new w.Event('input', { bubbles: true }));
const n = d.querySelectorAll('#cheat-body .cs-row').length;
chk('фильтр шпаргалки сузил список', n > 0 && n < 8, n);
d.querySelectorAll('#cheat-body .cs-row')[0].click();
chk('клик вставляет команду в терминал', /blackhole/.test(d.querySelector('#cmd').value), d.querySelector('#cmd').value);
chk('шпаргалка закрылась', !d.querySelector('#cheat').classList.contains('on'));
type('');

/* ── урок 9: полный сценарий netns ── */
const sel = d.querySelector('#lesson-sel');
sel.value = '8';
sel.dispatchEvent(new w.Event('change', { bubbles: true }));
chk('урок 9 загружен', /Network namespaces/.test(txt('#lesson-body')));
chk('стенд переключился на containers', d.querySelector('#scenario-sel').value === 'containers',
  d.querySelector('#scenario-sel').value);
[
  'ip netns add red',
  'ip link add veth-h type veth peer name veth-r',
  'ip link set veth-r netns red',
  'ip addr add 10.200.1.1/24 dev veth-h', 'ip link set veth-h up',
  'ip -n red addr add 10.200.1.2/24 dev veth-r', 'ip -n red link set veth-r up', 'ip -n red link set lo up',
  'ip netns exec red ping -c 2 10.200.1.1',
  'ip -n red route add default via 10.200.1.1', 'sysctl -w net.ipv4.ip_forward=1',
].forEach(run);
chk('урок 9 пройден эталонным решением', d.querySelectorAll('#lesson-body .task.done').length === 5,
  d.querySelectorAll('#lesson-body .task.done').length);
chk('в терминале успешный ping из netns', /0% packet loss/.test(txt('#term')));
d.querySelectorAll('#state-tabs button')[5].click();
chk('вкладка Netns показывает red', txt('#state-body').includes('red'));
d.querySelectorAll('#state-tabs button')[0].click();

/* ── переключение netns в панели состояния ── */
const chips = d.querySelectorAll('#nsbar .nschip');
chk('в панели есть чип netns red', chips.length === 2, chips.length);
chips[1].click();
chk('переключение на red показывает veth-r', txt('#state-body').includes('veth-r'));
chips[0].click();

/* ── сброс и сохранение ── */
d.querySelector('#btn-reset').click();
const saved = JSON.parse(w.localStorage.getItem('iptrainer.v1'));
chk('сброс убрал netns red', !Object.keys(saved.state.ns).includes('red'), Object.keys(saved.state.ns));
chk('прогресс сохранён', saved.progress && saved.progress.anatomy && saved.progress.anatomy.every(Boolean));
chk('история сохранена', Array.isArray(saved.history) && saved.history.length > 10, saved.history?.length);

/* ── встроенный selftest через терминал ── */
run('selftest');
const stLine = (txt('#term').match(/(\d+)\/(\d+) checks passed/) || []);
chk('команда selftest сообщает об успехе', stLine[1] && stLine[1] === stLine[2], stLine[0]);

/* ── перезагрузка страницы: состояние восстанавливается ── */
const dom2 = new JSDOM(html, { runScripts: 'dangerously', url: 'http://localhost/', pretendToBeVisual: true });
dom2.window.localStorage.setItem('iptrainer.v1', w.localStorage.getItem('iptrainer.v1'));
await new Promise((r) => dom2.window.addEventListener('load', r));
await new Promise((r) => setTimeout(r, 60));
chk('после перезагрузки открыт урок 9', /Network namespaces|пространства имён/.test(
  dom2.window.document.querySelector('#lesson-body').textContent));

/* ── регрессия: задания не должны засчитываться «вперёд» ── */
sel.value = '2';                                   // урок 3 «addr»
sel.dispatchEvent(new w.Event('change', { bubbles: true }));
chk('урок 3 загружен', /Объект addr/.test(txt('#lesson-body')), txt('#lesson-body').slice(0, 60));
run('ip link set eth0 up && ip addr add 10.0.0.5/24 dev eth0');
chk('закрыто ровно одно задание, будущие не самозачлись',
  d.querySelectorAll('#lesson-body .task.done').length === 1,
  d.querySelectorAll('#lesson-body .task.done').length);
run('ip addr add 10.0.0.6/24 dev eth0');
chk('второе задание закрылось', d.querySelectorAll('#lesson-body .task.done').length === 2,
  d.querySelectorAll('#lesson-body .task.done').length);
run('ip addr del 10.0.0.6/24 dev eth0');
chk('задание «удалите второй адрес» не зачлось раньше времени',
  d.querySelectorAll('#lesson-body .task.done').length === 2,
  d.querySelectorAll('#lesson-body .task.done').length);

/* ── сброс прогресса ── */
run('ip addr add 172.16.0.1/16 brd + dev eth1');   // задание 3
run('ip addr add 10.0.0.6/24 dev eth0');
run('ip addr del 10.0.0.6/24 dev eth0');           // задание 4
chk('к сбросу закрыто 4 задания', d.querySelectorAll('#lesson-body .task.done').length === 4,
  d.querySelectorAll('#lesson-body .task.done').length);
const btns = [...d.querySelectorAll('#lesson-body .linkbtn')];
chk('в панели есть две кнопки сброса прогресса', btns.length === 2, btns.length);
btns[0].click();
chk('сброс урока снял отметки', d.querySelectorAll('#lesson-body .task.done').length === 0,
  d.querySelectorAll('#lesson-body .task.done').length);
chk('сброс урока пересобрал стенд', !w.IPT.H.hasAddr(JSON.parse(w.localStorage.getItem('iptrainer.v1')).state, 'eth0', '10.0.0.5/24'));
run('progress reset all');
const prog = JSON.parse(w.localStorage.getItem('iptrainer.v1')).progress;
chk('команда progress reset all сняла все отметки',
  Object.values(prog).every((a) => a.every((x) => x === false)), JSON.stringify(prog));

/* ── разбор команды не роняет прокрутку терминала ── */
type('ip route add 10.20.30.0/24 via 192.168.1.1 dev eth0 metric 100 table 200');
chk('разбор длинной команды не падает', d.querySelectorAll('#bd-body .bd-tok').length === 12,
  d.querySelectorAll('#bd-body .bd-tok').length);
type('');

/* ── подсказки и «Решение» ── */
// после progress reset all панель урока чистая
const acts = () => [...d.querySelectorAll('#lesson-body .task')[0].querySelectorAll('.task-acts button')];
const hintBtn = () => acts().find((b) => /💡/.test(b.textContent));
const solBtn = () => acts().find((b) => /🔑|🔒/.test(b.textContent));
const boxes = () => d.querySelectorAll('#lesson-body .task')[0].querySelectorAll('.hintbox');

chk('«Решение» заперто, пока есть неоткрытые подсказки', solBtn().disabled === true);
chk('на запертой кнопке написано почему', /сначала подсказки/.test(solBtn().textContent), solBtn().textContent);
hintBtn().click();
chk('подсказка раскрылась', boxes().length === 1, boxes().length);
run('ip link show');
chk('подсказка пережила выполнение команды', boxes().length === 1, boxes().length);
chk('подсказки урока 3 исчерпаны — «Решение» открылось', solBtn().disabled === false && /🔑/.test(solBtn().textContent),
  solBtn().textContent);
solBtn().click();
chk('решение показалось и не стёрлось', /ip addr add 10\.0\.0\.5\/24 dev eth0/.test(
  d.querySelectorAll('#lesson-body .task')[0].textContent));
chk('кнопки автовставки в решении нет',
  ![...boxes()].some((b) => b.querySelector('button')));
chk('счётчик подсмотренных виден в шапке заданий',
  /подсмотрено решений/.test(d.querySelector('#lesson-body .tasks h4').textContent),
  d.querySelector('#lesson-body .tasks h4').textContent);
run('ip link set eth0 up && ip addr add 10.0.0.5/24 dev eth0');
chk('задание закрылось, раскрытое свернулось', boxes().length === 0, boxes().length);
d.querySelectorAll('#lesson-body .linkbtn')[0].click();
chk('сброс урока убрал и раскрытые подсказки', boxes().length === 0 && solBtn().disabled === true);
chk('сброс урока обнулил счётчик подсмотренных',
  !/подсмотрено решений/.test(d.querySelector('#lesson-body .tasks h4').textContent));

/* ── экзамен: ничего не должно отмечаться заранее ── */
run('progress reset all');
sel.value = '11';
sel.dispatchEvent(new w.Event('change', { bubbles: true }));
chk('экзамен загружен', d.querySelectorAll('#lesson-body .task').length === 8,
  d.querySelectorAll('#lesson-body .task').length);
chk('на старте экзамена нет закрытых заданий',
  d.querySelectorAll('#lesson-body .task.done').length === 0,
  d.querySelectorAll('#lesson-body .task.done').length);
['ip link set lo up', 'ip link set eth0 up', 'ip addr add 192.168.1.20/24 brd + dev eth0',
 'ip route add default via 192.168.1.1'].forEach(run);
chk('после трёх первых заданий закрыто ровно три',
  d.querySelectorAll('#lesson-body .task.done').length === 3,
  d.querySelectorAll('#lesson-body .task.done').length);
run('ping -c 1 10.10.0.1');
chk('DMZ-шлюз недоступен, пока не настроен eth1', /Destination Host Unreachable|Network is unreachable/.test(
  txt('#term').split('$ ping -c 1 10.10.0.1').pop()));
['ip link set eth1 up', 'ip addr add 10.10.0.5/24 dev eth1'].forEach(run);
chk('после настройки eth1 закрылось пятое задание',
  d.querySelectorAll('#lesson-body .task')[4].classList.contains('done'));
run('progress reset all');

console.log('\n\x1b[32mOK (' + ok.length + ')\x1b[0m');
ok.forEach((x) => console.log('  ✓ ' + x));
if (fail.length) {
  console.log('\n\x1b[31mFAIL (' + fail.length + ')\x1b[0m');
  fail.forEach((x) => console.log('  ✗ ' + x));
}
process.exitCode = fail.length ? 1 : 0;
