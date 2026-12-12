'use strict';
/*
 * Прототип связи: страница test.html в Chromium (компьютер и эмуляция iPhone)
 * против локальной имитации Apps Script (302 на другой адрес + CORS).
 * Запуск: node tests/connectivity.e2e.js
 */
const { chromium, devices } = require('playwright');
const { start } = require('../tools/gas-http');

(async () => {
  const srv = await start({ workers: 3 });
  const browser = await chromium.launch();
  const results = [];
  let failed = 0;
  try {
    for (const [label, ctxOpts] of [['desktop', {}], ['iPhone 13 (эмуляция, Chromium)', devices['iPhone 13']]]) {
      const ctx = await browser.newContext(ctxOpts);
      const page = await ctx.newPage();
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.goto(srv.siteUrl + 'test.html?run');
      await page.waitForFunction(() => !document.querySelector('#run').disabled && document.querySelectorAll('#steps li').length > 5, null, { timeout: 30000 });
      const sum = await page.textContent('#summary');
      const steps = await page.$$eval('#steps li', (els) => els.map((e) => e.className + ' | ' + e.querySelector('.t').textContent + ' | ' + e.querySelector('.d').textContent));
      results.push({ label, sum, steps, errors });
      if (!/Связь работает: сайт читает/.test(sum) || errors.length) failed++;
      await ctx.close();
    }
    // доступ «не Все»: Google отправляет на страницу входа без CORS — страница должна это ясно показать
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    await page.goto(srv.siteUrl + 'test.html');
    await page.fill('#url', srv.noAccessUrl);
    await page.click('#run');
    await page.waitForFunction(() => !document.querySelector('#run').disabled, null, { timeout: 20000 });
    const sum = await page.textContent('#summary');
    const steps = await page.$$eval('#steps li', (els) => els.map((e) => e.className + ' | ' + e.querySelector('.t').textContent));
    results.push({ label: 'доступ не «Все» (ожидается отказ)', sum, steps });
    if (!/НЕ работает/.test(sum)) failed++;
    await ctx.close();
  } finally {
    await browser.close();
    srv.close();
  }
  for (const r of results) {
    console.log('\n== ' + r.label + ': ' + r.sum.replace(/\s+/g, ' '));
    r.steps.forEach((s) => console.log('   ' + s));
    if (r.errors && r.errors.length) console.log('   PAGE ERRORS:', r.errors);
  }
  console.log('\nзапросы к имитации Apps Script:', JSON.stringify(srv.stats));
  console.log(failed ? `\nFAILED: ${failed}` : '\nOK');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
