'use strict';
/*
 * Сквозная проверка сайта docs/ в настоящем браузере (Chromium) против локальной имитации
 * опубликованного Apps Script (tools/gas-http.js: 302 на другой адрес, CORS, несколько процессов,
 * настоящая блокировка между ними). Google и GitHub Pages здесь НЕ участвуют — это проверка кода,
 * а не опубликованного сайта.
 *
 * Запуск: node --test tests/site.e2e.js
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const { chromium, devices } = require('playwright');
const { start } = require('../tools/gas-http');

const PASSWORD = 'test-password-1';
let srv;
let browser;
let actx;
let admin;
let screen;
const errors = [];
const screenApi = []; // все ответы API, которые получил большой экран
const phoneApi = []; // все ответы API, которые получили телефоны

function watch(page, tag, sink) {
  page.on('pageerror', (e) => errors.push(`${tag}: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`${tag} console: ${m.text()}`); });
  if (sink) {
    page.on('response', async (r) => {
      if (!/\/macros\/echo/.test(r.url())) return;
      try { sink.push(await r.text()); } catch (_) { /* */ }
    });
  }
}
const votesSheet = () => srv.emu.sheet(srv.ssId, 'Votes').slice(1).filter((r) => r[0] !== '');
const peopleSheet = () => srv.emu.sheet(srv.ssId, 'Participants').slice(1).filter((r) => r[0] !== '');

async function newPhone(device) {
  const ctx = await browser.newContext(devices[device]);
  const page = await ctx.newPage();
  watch(page, device, phoneApi);
  return { ctx, page };
}
async function qrUrl() {
  await screen.waitForFunction(() => /join\.html#k=/.test(document.querySelector('#qrUrl').textContent));
  return 'http://' + (await screen.textContent('#qrUrl'));
}
async function step(page, name, timeout = 20000) {
  try {
    await page.waitForSelector(`.step[data-step="${name}"].is-active`, { timeout });
  } catch (e) {
    const st = await page.evaluate(() => ({
      url: location.href,
      step: (document.querySelector('.step.is-active') || {}).dataset,
      msg: document.querySelector('#msgTitle') && document.querySelector('#msgTitle').textContent,
      toast: document.querySelector('#toast') && document.querySelector('#toast').textContent,
    })).catch(() => null);
    // последние ответы API телефонам — чтобы по тексту ошибки было видно, что ответил сервер
    const last = phoneApi.slice(-3).map((t) => String(t).slice(0, 400));
    throw new Error(`ждали шаг «${name}», а на телефоне: ${JSON.stringify(st)}; последние ответы API: ${JSON.stringify(last)}`);
  }
}
async function pickTeam(page, team) {
  await step(page, 'team');
  await page.click(`.tcard:not([disabled]):has(.tcard__name:text-is("${team}"))`);
  await page.waitForSelector('#sheet:not([hidden])');
  await page.click('#sheetYes');
}
async function phoneVote(page, url, v) {
  await page.goto(url);
  await step(page, 'name');
  await page.fill('#name', v.name);
  await page.click('#nameNext');
  await step(page, 'role');
  await page.click(`.role[data-role="${v.role}"]`);
  if (v.role === 'student') {
    await step(page, 'grade');
    await page.click(`#grades .tile:text-is("${v.grade}")`);
    await page.click(`#letters .tile:text-is("${v.letter}")`);
    await page.click('#gradeNext');
  }
  await pickTeam(page, v.team);
  if (!v.noWait) await step(page, 'done');
}
async function until(fn, ms = 15000) {
  const end = Date.now() + ms;
  while (!fn()) {
    if (Date.now() > end) throw new Error('условие не выполнилось за ' + ms + ' мс');
    await new Promise((r) => setTimeout(r, 200));
  }
}
const shot = (page, name) => (process.env.SHOTS ? page.screenshot({ path: `${process.env.SHOTS}/${name}.png` }) : null);
async function ask(page) {
  await page.waitForSelector('#dlgAsk[open]');
  await page.click('#askOk');
  await page.waitForFunction(() => !document.querySelector('#dlgAsk').open);
}
async function adminTab(name) {
  await admin.click(`#tabs button[data-tab="${name}"]`);
  await admin.waitForSelector(`#pane-${name}:not([hidden])`);
}
// .xlsx собирается без сжатия — читаем файлы из ZIP напрямую
function unzipStored(buf) {
  const out = {};
  let o = 0;
  while (buf.readUInt32LE(o) === 0x04034b50) {
    const size = buf.readUInt32LE(o + 18);
    const nl = buf.readUInt16LE(o + 26);
    const xl = buf.readUInt16LE(o + 28);
    const name = buf.slice(o + 30, o + 30 + nl).toString('utf8');
    out[name] = buf.slice(o + 30 + nl + xl, o + 30 + nl + xl + size).toString('utf8');
    o += 30 + nl + xl + size;
  }
  return out;
}

test.before(async () => {
  srv = await start({ workers: 4, password: PASSWORD });
  browser = await chromium.launch();
});
test.after(async () => {
  if (browser) await browser.close();
  if (srv) srv.close();
});

test('вход администратора: неверный пароль отклоняется, верный пускает в панель', async () => {
  actx = await browser.newContext({ viewport: { width: 1400, height: 900 }, acceptDownloads: true });
  admin = await actx.newPage();
  watch(admin, 'admin');
  await admin.goto(srv.siteUrl + 'admin.html');
  await admin.waitForURL(/login\.html\?next=admin/);
  await admin.fill('#pw', 'wrong-password');
  await admin.click('#btn');
  await admin.waitForSelector('#err:not([hidden])', { timeout: 15000 });
  assert.match(await admin.textContent('#err'), /пароль/i);
  await admin.fill('#pw', PASSWORD);
  await admin.click('#btn');
  await admin.waitForURL(/admin\.html/);
  await admin.waitForFunction(() => document.querySelectorAll('#bars .bar').length === 10, null, { timeout: 20000 });
  // пароль и токен не попадают ни в localStorage, ни в адрес
  const ls = await admin.evaluate(() => JSON.stringify(localStorage));
  assert.ok(!ls.includes(PASSWORD) && !/mcv_adm/.test(ls), 'вход хранится только в sessionStorage вкладки');
  assert.ok(!admin.url().includes(PASSWORD));
  // в журнале — неудачная и удачная попытка входа
  const log = srv.emu.sheet(srv.ssId, 'AuditLog').map((r) => r[2]);
  assert.ok(log.includes('login-failed') && log.includes('login'));
});

test('большой экран открывается без пароля; по настройке «только после входа» — страница входа', async () => {
  const anon = await browser.newContext({ viewport: { width: 1600, height: 900 } });
  const p = await anon.newPage();
  await p.goto(srv.siteUrl + 'screen.html');
  await p.waitForFunction(() => !document.body.classList.contains('is-loading'), null, { timeout: 20000 });
  assert.ok(!/login\.html/.test(p.url()), 'без пароля экран не уходит на вход');
  assert.equal(await p.locator('.col .team').count(), 10);
  assert.match(await p.locator('#qrUrl').textContent(), /join\.html#k=[a-z0-9]{10}$/);
  // организатор включает «экран только после входа»
  await adminTab('settings');
  await admin.click('#screenLogin');
  await admin.waitForFunction(() => document.querySelector('#screenLogin').classList.contains('on'), null, { timeout: 15000 });
  const p2 = await anon.newPage();
  await p2.goto(srv.siteUrl + 'screen.html');
  await p2.waitForURL(/login\.html\?next=screen/, { timeout: 20000 });
  await admin.click('#screenLogin');
  await admin.waitForFunction(() => !document.querySelector('#screenLogin').classList.contains('on'), null, { timeout: 15000 });
  await adminTab('control');
  await anon.close();

  [screen] = await Promise.all([actx.waitForEvent('page'), admin.click('#openScreen')]);
  watch(screen, 'screen', screenApi);
  await screen.setViewportSize({ width: 1600, height: 900 });
  await screen.waitForFunction(() => !document.body.classList.contains('is-loading'), null, { timeout: 20000 });
  assert.equal(await screen.locator('.col .team').count(), 10);
  assert.match(await qrUrl(), /\/join\.html#k=[a-z0-9]{10}$/);
});

test('страны: добавить из каталога, переименовать, переставить, удалить — экран обновляется', async () => {
  await adminTab('teams');
  await admin.click('#tAddOpen');
  await admin.waitForSelector('#catalog .cat', { timeout: 15000 });
  await admin.fill('#catSearch', 'Япония');
  await admin.click('#catalog .cat:not(:disabled)');
  await admin.waitForFunction(() => document.querySelectorAll('#tList .trow').length === 11, null, { timeout: 15000 });
  await admin.click('#dlgAdd .dlg__x');
  await screen.waitForFunction(() => document.querySelectorAll('.col .team').length === 11, null, { timeout: 20000 });
  const jp = admin.locator('#tList .trow[data-id="jp"]');
  assert.equal(await jp.locator('input[data-l="kk"]').inputValue(), 'Жапония', 'название на казахском подставлено');
  // переименовать
  await jp.locator('input[data-l="ru"]').fill('Страна восходящего солнца');
  await jp.locator('.ibtn--save').click();
  await screen.waitForFunction(() => document.body.textContent.includes('Страна восходящего солнца') || document.body.textContent.includes('СТРАНА ВОСХОДЯЩЕГО СОЛНЦА'), null, { timeout: 20000 });
  // переставить на одну позицию выше
  await admin.locator('#tList .trow[data-id="jp"] .ibtn[title="Выше"]').click();
  await until(() => srv.emu.sheet(srv.ssId, 'Teams').slice(1).filter((r) => r[7] === true || r[7] === 'TRUE').map((r) => r[0]).indexOf('jp') === 9);
  // удалить (голосов за неё нет)
  await admin.locator('#tList .trow[data-id="jp"] .ibtn--del').click();
  await ask(admin);
  await admin.waitForFunction(() => document.querySelectorAll('#tList .trow').length === 10, null, { timeout: 15000 });
  await screen.waitForFunction(() => document.querySelectorAll('.col .team').length === 10, null, { timeout: 20000 });
  assert.ok(srv.emu.sheet(srv.ssId, 'AuditLog').some((r) => r[2] === 'team:delete'));
  await adminTab('control');
});

let A;
let B;
test('два независимых телефона голосуют одновременно; экран считает, но не раскрывает выбор', async () => {
  A = await newPhone('iPhone 13');
  B = await newPhone('Pixel 5');
  const url = await qrUrl();
  await Promise.all([
    phoneVote(A.page, url, { name: 'Айдана Касымова', role: 'student', grade: '10', letter: 'А', team: 'Италия' }),
    phoneVote(B.page, url, { name: 'Ержан Сапаров', role: 'teacher', team: 'Франция' }),
  ]);
  assert.equal(votesSheet().length, 2);
  assert.equal(new Set(votesSheet().map((r) => r[4])).size, 2, 'номера голосов разные');
  await screen.waitForFunction(() => document.querySelector('#total').textContent === '2', null, { timeout: 20000 });
  await screen.waitForTimeout(4000); // анимации ленты
  await shot(screen, 'screen-votes');
  await shot(A.page, 'phone-done');
  const text = await screen.textContent('body');
  assert.ok(text.includes('Айдана'), 'имя ученика на экране');
  assert.ok(!text.includes('Касымова'), 'фамилия ученика на экране не показывается');
  // ни один ответ, полученный экраном, не содержит выбор или фамилию
  const all = screenApi.join('\n');
  assert.ok(screenApi.length > 2);
  assert.ok(!all.includes('Касымова') && !all.includes('Сапаров'), 'фамилий нет в ответах экрану');
  assert.ok(!/"teamId"|"counts"|"table"/.test(all), 'выбора нет в ответах экрану');
  // телефоны не видят чужих данных
  const ph = phoneApi.join('\n');
  assert.ok(!/"counts"|"table"|"standings":\[|"revealed"/.test(ph), 'итогов и чужих голосов в ответах телефонам нет');
  const bOnly = (await B.page.evaluate(() => document.body.textContent));
  assert.ok(!bOnly.includes('Касымова'));
});

test('повторный голос с того же телефона и повторное открытие QR не создают второй голос', async () => {
  // перезагрузка страницы — телефон помнит, что уже голосовал
  await A.page.reload();
  await step(A.page, 'done');
  // свежий QR-код того же раунда
  await A.page.goto(await qrUrl());
  await step(A.page, 'done');
  assert.equal(votesSheet().length, 2);
});

test('обрыв связи при отправке: автоматический повтор с тем же requestId не создаёт дубль', async () => {
  const C = await newPhone('iPhone 13');
  let dropped = 0;
  const rids = [];
  await C.page.route(/\/macros\/s\/.*\/exec/, async (route) => {
    const body = route.request().postData() || '';
    if (/"a":"vote"/.test(body)) {
      rids.push(JSON.parse(body).rid);
      if (!dropped) {
        dropped++;
        await route.fetch(); // запрос дошёл до сервера и записан…
        return route.abort('failed'); // …а ответ «потерялся»
      }
    }
    return route.continue();
  });
  await phoneVote(C.page, await qrUrl(), { name: 'Тимур Ахметов', role: 'student', grade: '11', letter: 'Б', team: 'Испания' });
  assert.equal(dropped, 1);
  assert.ok(rids.length >= 2, 'телефон повторил отправку');
  assert.equal(new Set(rids).size, 1, 'повтор ушёл с тем же requestId');
  assert.equal(votesSheet().length, 3, 'голос записан один раз');
  assert.equal(votesSheet().filter((r) => r[7] === rids[0]).length, 1);
  await C.ctx.close();
});

test('неверный QR-код и закрытое голосование', async () => {
  const D = await newPhone('iPhone 13');
  await D.page.goto(srv.siteUrl + 'join.html#k=zzzzzzzzzz');
  await step(D.page, 'msg');
  assert.match(await D.page.textContent('#msgTitle'), /QR/);
  // организатор закрывает приём голосов
  await admin.click('#open');
  await ask(admin);
  await admin.waitForFunction(() => document.querySelector('#open').getAttribute('aria-checked') === 'false', null, { timeout: 15000 });
  await D.page.goto(await qrUrl());
  await D.page.waitForFunction(() => /завершено/.test(document.querySelector('#msgTitle').textContent), null, { timeout: 20000 });
  await step(D.page, 'msg');
  // открываем снова
  await admin.click('#open');
  await admin.waitForFunction(() => document.querySelector('#open').getAttribute('aria-checked') === 'true', null, { timeout: 15000 });
  await D.ctx.close();
  assert.equal(votesSheet().length, 3);
});

test('второй раунд: новый QR, тот же человек голосует ещё раз, но не за ту же страну', async () => {
  const oldUrl = await qrUrl();
  await admin.click('#rNext');
  await ask(admin);
  await admin.waitForFunction(() => document.querySelector('#rNo').textContent === '2', null, { timeout: 15000 });
  // ждём именно второй раунд на экране: «другой QR» мог оказаться обычной сменой кода раз в минуту
  // ещё в первом раунде — такой код сервер уже не примет, и тест падал бы от совпадения по времени
  await screen.waitForFunction(() => { const t = document.querySelector('#roundTag'); return t && !t.hidden && /2/.test(t.textContent); }, null, { timeout: 20000 });
  await screen.waitForFunction((u) => !document.querySelector('#qrUrl').textContent.includes(u.split('#k=')[1]), oldUrl, { timeout: 20000 });
  // старый QR первого раунда больше не пускает
  const E = await newPhone('Pixel 5');
  await E.page.goto(oldUrl);
  await step(E.page, 'msg');
  await E.ctx.close();
  // Айдана (голосовала в первом раунде) открывает старый QR — её просят отсканировать код ещё раз,
  // а не показывают молча прошлый голос
  await A.page.goto(oldUrl);
  await step(A.page, 'msg');
  assert.match(await A.page.textContent('#msgTitle'), /QR/);
  // Айдана сканирует новый QR — сразу выбор страны, Италия недоступна
  await A.page.goto(await qrUrl());
  await step(A.page, 'team');
  assert.equal(await A.page.locator('.tcard:has(.tcard__name:text-is("Италия"))').isDisabled(), true);
  await pickTeam(A.page, 'Греция');
  await step(A.page, 'done');
  const v = votesSheet();
  assert.equal(v.length, 4);
  const pid = peopleSheet().find((r) => r[1] === 'Айдана Касымова')[0];
  assert.deepEqual(v.filter((r) => r[1] === pid).map((r) => [r[2], r[3]]), [[1, 'it'], [2, 'gr']]);
  await screen.waitForFunction(() => document.querySelector('#total').textContent === '4', null, { timeout: 20000 });
});

test('панель: изменить, добавить и удалить голос (с подтверждением), журнал', async () => {
  await adminTab('votes');
  await admin.click('#eye'); // показать голоса
  await admin.waitForFunction(() => document.querySelectorAll('#vRows tr').length === 4, null, { timeout: 15000 });
  // Ержан: Франция → Норвегия
  const row = admin.locator('#vRows tr', { hasText: 'Ержан Сапаров' });
  await row.locator('select').selectOption({ label: 'Норвегия' });
  await ask(admin);
  await until(() => votesSheet().some((r) => r[3] === 'no'));
  assert.ok(!votesSheet().some((r) => r[3] === 'fr'), 'голос перенесён, а не скопирован');
  // ручной голос учителю без телефона
  await admin.fill('#addName', 'Сауле Ибраева');
  await admin.selectOption('#addRole', 'teacher');
  await admin.selectOption('#addTeam', { label: 'Германия' });
  await admin.click('#addForm button[type=submit]');
  await admin.waitForFunction(() => document.querySelectorAll('#vRows tr').length === 5, null, { timeout: 15000 });
  assert.equal(votesSheet().filter((r) => r[5] === 'admin').length, 1);
  // удалить голос Тимура
  await admin.locator('#vRows tr', { hasText: 'Тимур Ахметов' }).locator('button.del').click();
  await ask(admin);
  await admin.waitForFunction(() => document.querySelectorAll('#vRows tr').length === 4, null, { timeout: 15000 });
  assert.equal(votesSheet().length, 4);
  await shot(admin, 'admin-votes');
  assert.ok(!peopleSheet().some((r) => r[1] === 'Тимур Ахметов'));
  // журнал действий организатора
  await adminTab('log');
  await admin.waitForFunction(() => /Удалён голос/.test(document.querySelector('#log').textContent), null, { timeout: 15000 });
  const log = await admin.textContent('#log');
  for (const s of ['Изменён голос', 'Голос добавлен вручную', 'Удалён голос', 'Начат новый раунд']) assert.ok(log.includes(s), s);
});

test('Excel и CSV совпадают с листом Votes', async () => {
  await adminTab('excel');
  const [dl] = await Promise.all([admin.waitForEvent('download'), admin.click('#xlDownload')]);
  assert.match(dl.suggestedFilename(), /^golosovanie_.*\.xlsx$/);
  const files = unzipStored(fs.readFileSync(await dl.path()));
  assert.ok(files['xl/workbook.xml'].includes('Голоса'));
  const sheet2 = files['xl/worksheets/sheet2.xml'];
  const ids = [...sheet2.matchAll(/<t xml:space="preserve">(v_[A-Za-z0-9_-]+)<\/t>/g)].map((m) => m[1]).sort();
  assert.deepEqual(ids, votesSheet().map((r) => r[0]).sort());
  const [dl2] = await Promise.all([admin.waitForEvent('download'), admin.click('#xlCsv button[data-k="votes"]')]);
  const csv = fs.readFileSync(await dl2.path(), 'utf8');
  const lines = csv.trim().split(/\r\n/);
  assert.equal(lines.length - 1, votesSheet().length);
  assert.ok(csv.charCodeAt(0) === 0xFEFF, 'CSV с BOM для Excel');
  // в файле нет служебных данных
  assert.ok(!/h_[A-Za-z0-9_-]{20,}/.test(Object.values(files).join('')), 'хеши устройств не выгружаются');
  assert.ok((await admin.getAttribute('#xlSheet', 'href')).length > 0, 'ссылка на Google Таблицу — только в панели');
});

// Все ячейки табло итогов действительно видны (а не только есть в DOM):
// ждём конца анимации шага, даём табло перерисоваться и проверяем прозрачность каждой ячейки
async function boardVisible(page, minShown) {
  await page.waitForFunction((k) => document.querySelector('#reveal').hidden &&
    document.querySelectorAll('#board .slot.is-shown').length >= k, minShown, { timeout: 30000 });
  await page.waitForTimeout(1500);
  const ops = await page.$$eval('#board .slot', (sl) => sl.map((x) => getComputedStyle(x).opacity));
  assert.ok(ops.length > 0 && ops.every((o) => o === '1'), 'табло итогов видно целиком, прозрачность ячеек: ' + ops.join(','));
}

test('церемония: места с последнего, нераскрытые не видны, клавиши на экране, победитель', async () => {
  await adminTab('control');
  await admin.click('#cerStart');
  await ask(admin);
  await screen.waitForFunction(() => document.body.classList.contains('mode-results'), null, { timeout: 20000 });
  const before = screenApi.length;
  await screen.waitForTimeout(3000);
  const fresh = screenApi.slice(before).join('\n');
  assert.ok(/"revealed":\[\]/.test(fresh), 'до первого шага места не передаются');
  // клавиша → на большом экране открывает следующее место
  await screen.keyboard.press('ArrowRight');
  await admin.waitForFunction(() => /Показано 1 из/.test(document.querySelector('#cerTxt').textContent), null, { timeout: 20000 });
  const n = Number((await admin.textContent('#cerTxt')).match(/из (\d+)/)[1]);
  const after = screenApi.slice(-1)[0];
  const rv = JSON.parse(after).results;
  assert.equal(rv.revealed.length, 1);
  assert.notEqual(rv.revealed[0].rank, 1, 'первым открывается не победитель');
  // после шага табло не пропадает: открытое место и «?» видны
  await boardVisible(screen, 1);
  // показать всё
  await admin.click('#cerAll');
  await ask(admin);
  await admin.waitForFunction((k) => document.querySelector('#cerTxt').textContent.includes(`(${k} из ${k})`), n, { timeout: 20000 });
  await screen.waitForFunction(() => /Победител|Winner|Жеңімпаз/i.test(document.body.textContent), null, { timeout: 30000 });
  await boardVisible(screen, n);
  await screen.waitForTimeout(1500);
  await shot(screen, 'screen-winner');
  // во время церемонии голосовать нельзя
  const F = await newPhone('iPhone 13');
  await F.page.goto(await qrUrl());
  await step(F.page, 'msg');
  await F.ctx.close();
  await admin.click('#cerStop');
  await ask(admin);
  await screen.waitForFunction(() => document.body.classList.contains('mode-vote'), null, { timeout: 20000 });
});

test('полноэкранный режим по клавише F; вход в панель с экрана — кнопка и клавиша A', async () => {
  await screen.bringToFront();
  // кнопка «Панель организатора» появляется при движении мыши и ведёт в панель (новая вкладка)
  await screen.mouse.move(300, 300);
  await screen.mouse.move(320, 310);
  await screen.waitForFunction(() => !document.querySelector('#admLink').classList.contains('off'));
  assert.equal(await screen.getAttribute('#admLink', 'href'), 'admin.html');
  assert.equal(await screen.getAttribute('#admLink', 'target'), '_blank');
  assert.ok(await screen.isVisible('#admLink'));
  const [byKey] = await Promise.all([screen.context().waitForEvent('page'), screen.keyboard.press('a')]);
  await byKey.waitForLoadState();
  assert.match(byKey.url(), /\/(admin|login)\.html/);
  await byKey.close();
  await screen.bringToFront();
  await screen.keyboard.press('f');
  const fs1 = await screen.waitForFunction(() => !!document.fullscreenElement, null, { timeout: 5000 }).then(() => true, () => false);
  console.log('# полноэкранный режим:', fs1 ? 'включился' : 'не включился (headless)');
  if (!fs1) test.diagnostic('headless Chromium не перешёл в полноэкранный режим — проверьте вручную на проекторе');
});

test('сброс тестовых голосов: архив в таблице, страны и настройки на месте, запись в журнале', async () => {
  await adminTab('settings');
  await admin.click('#reset');
  await admin.waitForSelector('#dlgAsk[open]');
  await admin.fill('#askInput', 'СБРОС');
  await admin.click('#askOk');
  await admin.waitForFunction(() => document.querySelector('#stTotal').textContent === '0', null, { timeout: 20000 });
  assert.equal(votesSheet().length, 0);
  assert.equal(peopleSheet().length, 0);
  const names = srv.emu.sheetNames(srv.ssId);
  assert.ok(names.some((n) => /^Архив .* · Голоса$/.test(n)));
  assert.equal(srv.emu.sheet(srv.ssId, 'Teams').slice(1).filter((r) => r[0]).length, 10);
  assert.ok(srv.emu.sheet(srv.ssId, 'AuditLog').some((r) => r[2] === 'reset'));
  await screen.waitForFunction(() => document.querySelector('#total').textContent === '0', null, { timeout: 20000 });
  // после сброса телефон снова может голосовать
  await A.page.goto(await qrUrl());
  await step(A.page, 'name');
});

test('плавность: экономный режим ?fx=lite выключает лучи и запоминается, ?fx=full возвращает полный', async () => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const p = await ctx.newPage();
  watch(p, 'fx');
  const lite = () => p.evaluate(() => document.documentElement.classList.contains('fx-lite'));
  const beams = () => p.evaluate(() => getComputedStyle(document.querySelector('.stage__beams')).display);
  await p.goto(srv.siteUrl + 'index.html?fx=full');
  assert.equal(await lite(), false);
  assert.equal(await beams(), 'block');
  await p.goto(srv.siteUrl + 'index.html?fx=lite');
  assert.equal(await lite(), true);
  assert.equal(await beams(), 'none');
  // выбор запомнился на этом устройстве — и на других страницах тоже
  await p.goto(srv.siteUrl + 'screen.html');
  assert.equal(await lite(), true);
  await p.waitForSelector('#qrUrl');
  await p.goto(srv.siteUrl + 'index.html?fx=full');
  assert.equal(await lite(), false);
  await p.goto(srv.siteUrl + 'index.html');
  assert.equal(await lite(), false);
  // на фоне двигаются только transform и opacity: никаких анимированных фильтров и наложений
  const heavy = await p.evaluate(() => [...document.querySelectorAll('*')].flatMap((el) => {
    const out = [];
    for (const pseudo of [null, '::before', '::after']) {
      const cs = getComputedStyle(el, pseudo);
      if (cs.mixBlendMode !== 'normal') out.push(el.className + (pseudo || '') + ' mix-blend-mode');
      if (cs.backdropFilter && cs.backdropFilter !== 'none') out.push(el.className + (pseudo || '') + ' backdrop-filter');
    }
    return out;
  }));
  assert.deepEqual(heavy, []);
  await ctx.close();
});

test('снег: идёт по умолчанию, только transform; гаснет в экономном режиме; W и ?snow=0 выключают и запоминают', async () => {
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
  const p = await ctx.newPage();
  watch(p, 'snow');
  const snow = () => p.evaluate(() => {
    const s = document.querySelector('.snow');
    const i = s.querySelectorAll('i');
    const pick = (el, ps) => { const cs = getComputedStyle(el, ps); return { name: cs.animationName, img: cs.backgroundImage }; };
    const shown = [...i].filter((x) => getComputedStyle(x).display !== 'none');
    return { display: getComputedStyle(s).display, count: shown.length, falls: [...new Set(shown.map((x) => pick(x).name))].sort(), size: shown[0] ? shown[0].getBoundingClientRect().width / parseFloat(getComputedStyle(shown[0]).getPropertyValue('--s')) : 0 };
  });
  await p.goto(srv.siteUrl + 'screen.html?fx=full');
  await p.waitForSelector('#qrUrl');
  let st = await snow();
  assert.equal(st.display, 'block');
  // на большом экране — 40 снежинок, крупнее (для проектора); три угла падения
  assert.equal(st.count, 40);
  assert.deepEqual(st.falls, ['snowfall', 'snowfall-l', 'snowfall-r']);
  assert.ok(Math.abs(st.size - 1.45) < 0.01, 'масштаб снежинок на большом экране: ' + st.size);
  // ключевые кадры снега двигают только transform: проверяем правила стилей страницы
  const kf = await p.evaluate(() => {
    const out = {};
    for (const sh of document.styleSheets) {
      let rules;
      try { rules = sh.cssRules; } catch (e) { continue; }
      for (const r of rules) if (r.type === CSSRule.KEYFRAMES_RULE && /^snow/.test(r.name)) {
        out[r.name] = [...r.cssRules].flatMap((k) => [...k.style]);
      }
    }
    return out;
  });
  assert.deepEqual(Object.keys(kf).sort(), ['snowfall', 'snowfall-l', 'snowfall-r']);
  for (const [name, props] of Object.entries(kf)) assert.ok(props.every((x) => x === 'transform'), name + ': ' + props.join(','));
  // снег позади QR-кода: QR лежит выше сцены
  const z = await p.evaluate(() => {
    const qr = document.querySelector('#qrSvg').getBoundingClientRect();
    return [[0.1, 0.1], [0.9, 0.1], [0.1, 0.9], [0.9, 0.9], [0.3, 0.5]].map(([fx, fy]) => {
      const el = document.elementFromPoint(qr.left + qr.width * fx, qr.top + qr.height * fy);
      return !!el && !!el.closest('.qr__card') && !el.closest('.stage');
    });
  });
  assert.deepEqual(z, [true, true, true, true, true], 'QR-код не перекрыт снегом');
  // клавиша W выключает снег и запоминает выбор
  await p.keyboard.press('w');
  assert.equal((await snow()).display, 'none');
  await p.reload();
  await p.waitForSelector('#qrUrl');
  assert.equal((await snow()).display, 'none');
  await p.keyboard.press('w');
  assert.equal((await snow()).display, 'block');
  // ?snow=0 — то же через адрес; ?snow=1 возвращает
  await p.goto(srv.siteUrl + 'index.html?snow=0');
  assert.equal((await snow()).display, 'none');
  await p.goto(srv.siteUrl + 'index.html?snow=1');
  assert.equal((await snow()).display, 'block');
  // экономный режим убирает снег целиком
  await p.goto(srv.siteUrl + 'index.html?fx=lite');
  assert.equal((await snow()).display, 'none');
  await p.goto(srv.siteUrl + 'index.html?fx=full');
  assert.equal((await snow()).display, 'block');
  // на телефоне — 24 снежинки обычного размера
  await p.setViewportSize({ width: 390, height: 844 });
  await p.goto(srv.siteUrl + 'index.html');
  st = await snow();
  assert.equal(st.count, 24);
  assert.ok(Math.abs(st.size - 1) < 0.01, 'масштаб снежинок на телефоне: ' + st.size);
  await ctx.close();
});

test('страницы без ошибок JavaScript', () => {
  assert.deepEqual(errors.filter((e) => !/Failed to load resource/.test(e)), []);
});
