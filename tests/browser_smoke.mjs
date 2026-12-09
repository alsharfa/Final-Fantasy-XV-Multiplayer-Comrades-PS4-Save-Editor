// Test-only browser adapter exercises the real interface without a Tauri window.
// Parsing, encryption and actual file writes are tested separately against ForgeCore.
// Run: node tests/browser_smoke.mjs
// Optional: CHROMIUM_EXECUTABLE=/path/to/chromium PLAYWRIGHT_MODULE=/path/to/playwright
// Optional: FFXV_UI_FIXTURE_DIR=/path/with/gameplay0-summary.json/and/avatar0-summary.json
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import { resolve, dirname, join, extname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { richTestState } from './ui_test_state.mjs';
const require = createRequire(import.meta.url);
let playwright;
try { playwright = require(process.env.PLAYWRIGHT_MODULE || 'playwright'); }
catch (error) {
  if (!process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES) throw new Error('Install Playwright to run browser smoke checks: npm install --no-save playwright', { cause: error });
  playwright = require(join(process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES, 'playwright'));
}
const project = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ui = join(project, 'ui'), shots = process.env.UI_SCREENSHOT_DIR || join(project, 'artifacts', 'ui-checks');
await mkdir(shots, { recursive: true });
const server = createServer(async (req, res) => {
  try {
    const path = resolve(ui, '.' + new URL(req.url, 'http://localhost').pathname.replace(/\/$/, '/index.html'));
    if (!path.startsWith(ui + sep)) throw new Error('Invalid path');
    const bytes = await readFile(path);
    res.writeHead(200, { 'Content-Type': ({ '.mjs': 'text/javascript', '.css': 'text/css', '.html': 'text/html' })[extname(path)] || 'application/octet-stream' });
    res.end(bytes);
  } catch { res.writeHead(404).end(); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const url = `http://127.0.0.1:${server.address().port}`;
let browser;
const errors = [], checks = [];
try {
  browser = await playwright.chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_EXECUTABLE || undefined, args: ['--no-sandbox'] });
  const page = await browser.newPage({ viewport: { width: 1160, height: 780 } });
  page.on('pageerror', error => errors.push(String(error)));
  await page.addInitScript(({ rich }) => {
    window.__mock = { state: { ...structuredClone(rich), gameplay: null, avatar: null }, rich, calls: [], delay: 0, failApply: false };
    window.__TAURI__ = { core: { invoke: async (command, args = {}) => {
      const mock = window.__mock;
      mock.calls.push({ command, args: structuredClone(args) });
      if (command === 'set_form_dirty') { mock.formDirty = args.dirty; return; }
      if (mock.delay) await new Promise(resolve => setTimeout(resolve, mock.delay));
      if (command === 'status') return structuredClone(mock.state);
      if (command === 'open_gameplay') { mock.state = structuredClone(mock.rich); return structuredClone(mock.state); }
      if (command === 'load_avatar') { mock.state.avatar = structuredClone(mock.rich.avatar); return structuredClone(mock.state); }
      if (command === 'catalog') return [{ name: 'Test catalog item', kind: 'Item', category: 'Materials', fixIdHex: '0x01000000', bank: 1 }];
      if (command.startsWith('apply_')) {
        if (mock.failApply) throw new Error('Synthetic apply failure');
        const kind = command === 'apply_avatar' ? 'avatar0' : 'gameplay0';
        mock.state.dirty = [...new Set([...mock.state.dirty, kind])]; mock.state.canExport = true;
        mock.state.lastVerification = { result: 'PASS', changedBytes: 1 };
        if (kind === 'avatar0') Object.assign(mock.state.avatar, args.edits);
        else {
          if (args.edits.gil != null) mock.state.gameplay.gil = args.edits.gil;
          if (args.edits.kw != null) mock.state.gameplay.kw = args.edits.kw;
          for (const row of args.edits.weaponEdits || []) Object.assign(mock.state.gameplay.weapons.find(x => x.bank === row.bank), row);
          for (const row of args.edits.chocoboEdits || []) Object.assign(mock.state.gameplay.chocobos.find(x => x.index === row.index), row);
        }
        return structuredClone(mock.state);
      }
      if (command === 'export_saves') { mock.state.dirty = []; return { files: ['TEST-ONLY/gameplay0.save'], backups: [], status: structuredClone(mock.state) }; }
      throw new Error(`Unexpected command ${command}`);
    } } };
  }, { rich: richTestState() });
  await page.goto(url);
  await page.waitForFunction(() => document.querySelector('#open-button').disabled === false);
  assert.match(await page.locator('#content').innerText(), /Your next chapter/);
  await page.locator('#open-button').click();
  await page.waitForFunction(() => document.querySelector('#save-name').textContent === 'Synthetic test Glaive');
  checks.push('empty state, native open and populated dashboard');

  const navigate = async id => { await page.locator(`[data-page="${id}"]`).click(); await page.waitForFunction(value => document.querySelector(`#content`).classList.contains(`page-${value}`), id); };
  for (const viewport of [{ width: 1160, height: 780 }, { width: 1000, height: 700 }, { width: 960, height: 640 }]) {
    await page.setViewportSize(viewport);
    for (const id of ['dashboard', 'currency', 'character', 'chocobos', 'weapons', 'abilities', 'collections', 'inventory', 'database']) {
      await navigate(id);
      const layout = await page.evaluate(() => ({ width: document.documentElement.scrollWidth, height: document.documentElement.scrollHeight, w: innerWidth, h: innerHeight, footer: document.querySelector('.statusbar').getBoundingClientRect().bottom }));
      assert.equal(layout.width <= layout.w, true, `${id}: document overflows horizontally at ${viewport.width}`);
      assert.equal(layout.height <= layout.h, true, `${id}: document overflows vertically at ${viewport.height}`);
      assert.equal(layout.footer <= layout.h, true, `${id}: footer is clipped`);
      if (id === 'weapons') await page.screenshot({ path: join(shots, `weapons-${viewport.width}x${viewport.height}.png`) });
    }
    checks.push(`all nine pages fit ${viewport.width}×${viewport.height}`);
  }
  await page.setViewportSize({ width: 1160, height: 780 });
  await navigate('dashboard');
  await page.screenshot({ path: join(shots, 'dashboard-1160x780.png') });

  await navigate('weapons');
  assert.equal(await page.locator('[name="visibleAbility1"]').inputValue(), String(0x0105ce8f));
  assert.equal(await page.locator('[name="visibleAbility2"]').inputValue(), String(0x0105e7ca));
  await page.locator('[name="attack"]').fill('400');
  await page.locator('[data-action="apply-weapon"]').click();
  await page.waitForFunction(() => document.querySelector('#pending-badge').textContent.includes('to export'));
  let payload = await page.evaluate(() => window.__mock.calls.filter(x => x.command === 'apply_gameplay').at(-1).args.edits.weaponEdits[0]);
  assert.equal(payload.attack, 400); assert.equal(payload.ability1, 0x0105e7ca); assert.equal(payload.ability2, 0x0105ce8f);
  assert.deepEqual(payload.statusAdjust.slice(11, 16), [-30, 25, -10, 8, -7]);
  assert.equal(payload.statusAdjust[5], 135);
  checks.push('weapon identity, unknown slots, signed resistance and reversed ability payload');

  await navigate('character');
  await page.locator('[name="hp"]').fill('1100');
  await page.locator('[data-action="apply-character"]').click();
  await page.waitForFunction(() => window.__mock.calls.some(x => x.command === 'apply_avatar'));
  payload = await page.evaluate(() => window.__mock.calls.filter(x => x.command === 'apply_avatar').at(-1).args.edits);
  assert.equal(payload.hp, 1100); assert.equal(payload.hpMax, 1200);
  checks.push('persistent character changes use avatar command');

  await navigate('chocobos');
  await page.locator('[name="stamina"]').fill('90');
  await page.locator('[data-action="apply-chocobo"]').click();
  await page.waitForFunction(() => window.__mock.calls.some(x => x.command === 'apply_gameplay' && x.args.edits.chocoboEdits));
  payload = await page.evaluate(() => window.__mock.calls.filter(x => x.args.edits?.chocoboEdits).at(-1).args.edits.chocoboEdits[0]);
  assert.equal(payload.speed, 40.531433); assert.equal(payload.index, 0);
  checks.push('Chocobo float precision and identity survive unrelated field edits');

  await navigate('abilities');
  await page.locator('[data-row="3"]').click();
  await page.locator('[name="abilityLevel"]').fill('9');
  await page.locator('[data-action="apply-ability"]').click();
  await page.waitForFunction(() => window.__mock.calls.some(x => x.args.edits?.characterAbilityEdits));
  payload = await page.evaluate(() => window.__mock.calls.filter(x => x.args.edits?.characterAbilityEdits).at(-1).args.edits.characterAbilityEdits[0]);
  assert.equal(payload.level, 9); assert.equal(payload.recordIndex, 3); assert.equal(payload.weaponBank, -1);
  await page.locator('[data-tab="sigils"]').click();
  await page.locator('[data-row="5"]').click();
  assert.equal(await page.locator('[data-action="own-sigil"]').isDisabled(), true);
  await page.locator('[data-row="4"]').click();
  await page.locator('[data-action="own-sigil"]').click();
  await page.waitForFunction(() => window.__mock.calls.some(x => x.args.edits?.sigilEdits));
  await page.locator('[data-tab="tree"]').click();
  assert.equal(await page.locator('#content .edit-input').count(), 0);
  checks.push('ability records, protected Sigils and read-only ability tree');

  await navigate('inventory');
  await page.locator('#item-search').fill('iron');
  await page.locator('[data-action="max-inventory"]').click();
  await page.locator('#confirm-accept').click();
  await page.waitForFunction(() => window.__mock.calls.some(x => x.args.edits?.inventoryEdits));
  payload = await page.evaluate(() => window.__mock.calls.filter(x => x.args.edits?.inventoryEdits).at(-1).args.edits.inventoryEdits);
  assert.equal(payload.length, 2); assert.equal(payload.every(x => x.owned && x.quantity === 99), true);
  checks.push('bulk inventory applies whole group with explicit confirmation');
  await navigate('collections');
  await page.locator('[data-row="15"]').click();
  await page.locator('[name="itemQuantity"]').fill('2');
  await page.locator('[data-action="apply-item"]').click();
  await page.waitForFunction(() => window.__mock.calls.some(x => x.args.edits?.collectionEdits));
  payload = await page.evaluate(() => window.__mock.calls.filter(x => x.args.edits?.collectionEdits).at(-1).args.edits.collectionEdits[0]);
  assert.deepEqual(payload, { kind: 'treasures', fixId: 15, quantity: 2 });
  checks.push('collection group and item identity preserved');

  await navigate('database');
  await page.locator('[data-action="load-catalog"]').click();
  await page.locator('#database-search').fill('Materials');
  assert.match(await page.locator('tbody').innerText(), /Test catalog item/);
  checks.push('read-only database loading and filtering');

  await navigate('currency');
  await page.locator('[name="gil"]').fill('500');
  await page.locator('[data-page="dashboard"]').click();
  await page.locator('#confirm-dialog [value="cancel"]').click();
  assert.equal(await page.locator('[name="gil"]').inputValue(), '500');
  await page.locator('[data-page="dashboard"]').click();
  await page.locator('#confirm-accept').click();
  await page.waitForFunction(() => document.querySelector('#content').classList.contains('page-dashboard'));
  assert.equal(await page.evaluate(() => window.__mock.formDirty), false);
  checks.push('unapplied navigation guard keeps values on cancel and clears guard on discard');

  await navigate('currency');
  await page.locator('[name="gil"]').fill('501');
  await page.evaluate(() => { window.__mock.failApply = true; });
  await page.locator('[data-action="apply-currency"]').click();
  await page.waitForFunction(() => document.querySelector('#message').textContent.includes('Synthetic apply failure'));
  assert.equal(await page.locator('[name="gil"]').inputValue(), '501');
  assert.equal(await page.evaluate(() => window.__mock.formDirty), true);
  checks.push('failed Apply retains user input and dirty state');
  await page.evaluate(() => { window.__mock.failApply = false; window.__mock.delay = 300; });
  const click = page.locator('[data-action="apply-currency"]').click();
  await page.waitForFunction(() => document.body.classList.contains('is-busy'));
  assert.equal(await page.locator('#open-button').isDisabled(), true);
  assert.equal(await page.locator('[data-page="weapons"]').isDisabled(), true);
  await click;
  await page.waitForFunction(() => !document.body.classList.contains('is-busy'));
  await page.evaluate(() => { window.__mock.delay = 0; });
  checks.push('busy operations disable navigation, actions and file opening');

  await page.locator('[name="gil"]').fill('502');
  await page.locator('#export-button').click();
  await page.locator('#confirm-accept').click();
  await page.waitForFunction(() => document.querySelector('#message').textContent.includes('Exported'));
  assert.equal(await page.locator('[name="gil"]').inputValue(), '502');
  assert.equal(await page.locator('#export-button').isDisabled(), false);
  assert.equal(await page.evaluate(() => window.__mock.formDirty), true);
  checks.push('export preserves unapplied inputs and supports repeat export');

  if (process.env.FFXV_UI_FIXTURE_DIR) {
    const fixture = { ...richTestState(), gameplay: JSON.parse(await readFile(join(process.env.FFXV_UI_FIXTURE_DIR, 'gameplay0-summary.json'), 'utf8')),
      avatar: JSON.parse(await readFile(join(process.env.FFXV_UI_FIXTURE_DIR, 'avatar0-summary.json'), 'utf8')) };
    await page.evaluate(fixture => { window.__mock.rich = fixture; }, fixture);
    await page.locator('#open-button').click();
    await page.waitForFunction(() => !document.querySelector('#content').classList.contains('is-busy'));
    for (const id of ['dashboard', 'currency', 'character', 'chocobos', 'weapons', 'abilities', 'collections', 'inventory']) await navigate(id);
    await navigate('weapons');
    assert.match(await page.locator('#content').innerText(), /No active-player weapons/);
    checks.push('actual Go-produced synthetic save summaries render nullable and empty structures');
  }
  const preview = await browser.newPage({ viewport: { width: 1160, height: 780 } });
  preview.on('pageerror', error => errors.push(String(error)));
  await preview.goto(url);
  await preview.waitForFunction(() => document.querySelector('#message').textContent.includes('Interface preview only'));
  assert.equal(await preview.locator('#open-button').isDisabled(), true);
  checks.push('browser preview explicitly reports no connected save engine');
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ passed: checks.length, checks, browserErrors: errors, screenshots: shots }, null, 2));
} finally {
  await browser?.close();
  await new Promise(resolve => server.close(resolve));
}
