// DOM/event integration checks using the actual application modules.
// This does not validate browser layout, WebView2, native dialogs or console behavior.
// Install jsdom as a test-only dependency. Run with:
// node --experimental-vm-modules --test tests/ui_dom.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import { richTestState } from './ui_test_state.mjs';
const require = createRequire(import.meta.url);
const { JSDOM, VirtualConsole } = require(process.env.JSDOM_MODULE || 'jsdom');
const project = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const [html, appSource, logicSource] = await Promise.all(['index.html', 'app.mjs', 'logic.mjs'].map(name => readFile(join(project, 'ui', name), 'utf8')));
const clone = value => JSON.parse(JSON.stringify(value));
const wait = async predicate => {
  for (let n = 0; n < 150; n++) { if (predicate()) return; await new Promise(resolve => setTimeout(resolve, 5)); }
  assert.fail('Timed out waiting for interface state');
};

async function setup(initial = null, native = true) {
  const errors = [], virtualConsole = new VirtualConsole();
  virtualConsole.on('jsdomError', error => errors.push(String(error)));
  const dom = new JSDOM(html, { url: 'https://ui-test.invalid', runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole });
  const { window } = dom, d = window.document;
  window.HTMLDialogElement.prototype.showModal = function() { this.open = true; };
  window.HTMLDialogElement.prototype.close = function(value) { this.returnValue = value; this.open = false; this.dispatchEvent(new window.Event('close')); };
  d.querySelector('#confirm-dialog').addEventListener('click', event => {
    const button = event.target.closest('button[value]');
    if (button) { event.preventDefault(); d.querySelector('#confirm-dialog').close(button.value); }
  });
  const rich = richTestState();
  const mock = { state: initial ? clone(initial) : { ...rich, gameplay: null, avatar: null }, rich, calls: [], formDirty: false, failApply: false, delay: 0, cancelOpen: false, cancelAvatar: false, cancelExport: false };
  if (native) window.__TAURI__ = { core: { invoke: async (command, args = {}) => {
    mock.calls.push({ command, args: clone(args) });
    if (command === 'set_form_dirty') { mock.formDirty = args.dirty; return; }
    if (mock.delay) await new Promise(resolve => setTimeout(resolve, mock.delay));
    if (command === 'status') return clone(mock.state);
    if (command === 'open_gameplay') { if (mock.cancelOpen) return null; mock.state = clone(mock.rich); return clone(mock.state); }
    if (command === 'load_avatar') { if (mock.cancelAvatar) return null; mock.state.avatar = clone(mock.rich.avatar); return clone(mock.state); }
    if (command === 'catalog') return [{ name: 'Test catalog item', kind: 'Item', category: 'Materials', fixIdHex: '0x01000000', bank: 1 }];
    if (command.startsWith('apply_')) {
      if (mock.failApply) throw new Error('Synthetic apply failure');
      const kind = command === 'apply_avatar' ? 'avatar0' : 'gameplay0';
      mock.state.dirty = [...new Set([...mock.state.dirty, kind])]; mock.state.canExport = true;
      mock.state.lastVerification = { result: 'PASS', changedBytes: 1 };
      if (kind === 'avatar0') Object.assign(mock.state.avatar, clone(args.edits));
      else {
        if (args.edits.gil != null) mock.state.gameplay.gil = args.edits.gil;
        if (args.edits.kw != null) mock.state.gameplay.kw = args.edits.kw;
        for (const row of args.edits.weaponEdits || []) Object.assign(mock.state.gameplay.weapons.find(x => x.bank === row.bank), clone(row));
        for (const row of args.edits.chocoboEdits || []) Object.assign(mock.state.gameplay.chocobos.find(x => x.index === row.index), clone(row));
        for (const row of args.edits.inventoryEdits || []) Object.assign(mock.state.gameplay.inventoryGroups.find(x => x.kind === row.kind).entries.find(x => x.fixId === row.fixId), clone(row));
        for (const row of args.edits.collectionEdits || []) Object.assign(mock.state.gameplay.collections.find(x => x.kind === row.kind).entries.find(x => x.fixId === row.fixId), clone(row), { owned: true });
        for (const row of args.edits.characterAbilityEdits || []) Object.assign(mock.state.gameplay.abilitiesSigils.characterAbilities.find(x => x.recordIndex === row.recordIndex), clone(row));
        for (const row of args.edits.sigilEdits || []) Object.assign(mock.state.gameplay.abilitiesSigils.sigils.find(x => x.bank === row.bank), clone(row));
      }
      return clone(mock.state);
    }
    if (command === 'export_saves') { if (mock.cancelExport) return null; mock.state.dirty = []; return { files: ['TEST-ONLY/gameplay0.save'], backups: [], status: clone(mock.state) }; }
    throw new Error(`Unexpected command ${command}`);
  } } };
  const context = dom.getInternalVMContext();
  const logic = new vm.SourceTextModule(logicSource, { context, identifier: 'logic.mjs' });
  const app = new vm.SourceTextModule(appSource, { context, identifier: 'app.mjs' });
  await app.link(specifier => { assert.equal(specifier, './logic.mjs'); return logic; });
  await app.evaluate();
  const q = selector => { const el = d.querySelector(selector); assert.ok(el, `Element missing: ${selector}`); return el; };
  const click = async selector => { q(selector).click(); await new Promise(resolve => setTimeout(resolve, 10)); };
  const fill = async (selector, value) => { const el = q(selector); el.value = value; el.dispatchEvent(new window.Event('input', { bubbles: true })); await new Promise(resolve => setTimeout(resolve, 10)); };
  const navigate = async id => { await click(`[data-page="${id}"]`); await wait(() => q('#content').classList.contains(`page-${id}`)); };
  const lastApply = () => mock.calls.filter(x => x.command.startsWith('apply_')).at(-1);
  return { dom, d, q, click, fill, navigate, mock, errors, lastApply };
}

test('all original pages render and native open / preview / missing backend states are explicit', async () => {
  const ui = await setup();
  try {
    assert.match(ui.q('#content').textContent, /Your next chapter/);
    await ui.click('#open-button');
    assert.equal(ui.q('#save-name').textContent, 'Synthetic test Glaive');
    for (const id of ['dashboard', 'currency', 'character', 'chocobos', 'weapons', 'abilities', 'collections', 'inventory', 'database']) {
      await ui.navigate(id);
      assert.ok(ui.q('#content').textContent.trim().length > 0);
    }
    await ui.click('#about-button');
    assert.match(ui.q('#content').textContent, /No Python/);
    assert.deepEqual(ui.errors, []);
  } finally { ui.dom.window.close(); }
  const preview = await setup(null, false);
  assert.match(preview.q('#message').textContent, /Interface preview only/);
  assert.equal(preview.q('#open-button').disabled, true);
  preview.dom.window.close();
  const missing = await setup({ ...richTestState(), gameplay: null, avatar: null, backendReady: false, backendError: 'ForgeCore was not found' });
  assert.match(missing.q('#message').textContent, /ForgeCore was not found/);
  assert.equal(missing.q('#open-button').disabled, true);
  missing.dom.window.close();
});

test('weapon interface emits correct full record with reversed abilities and preserved signed/opaque values', async () => {
  const ui = await setup(richTestState());
  try {
    await ui.navigate('weapons');
    assert.equal(ui.q('[name=visibleAbility1]').value, String(0x0105ce8f));
    assert.equal(ui.q('[name=visibleAbility2]').value, String(0x0105e7ca));
    await ui.fill('[name=attack]', '400');
    assert.equal(ui.mock.formDirty, true);
    await ui.click('[data-action=apply-weapon]');
    const row = ui.lastApply().args.edits.weaponEdits[0];
    assert.equal(row.attack, 400); assert.equal(row.bank, 7); assert.equal(row.ability1, 0x0105e7ca); assert.equal(row.ability2, 0x0105ce8f);
    assert.deepEqual(row.statusAdjust.slice(11, 16), [-30, 25, -10, 8, -7]);
    assert.equal(row.statusAdjust[5], 135);
    assert.equal(ui.mock.formDirty, false);
    assert.match(ui.q('#pending-badge').textContent, /to export/);
    assert.match(ui.q('#verification-status').textContent, /PASS/);
    assert.deepEqual(ui.errors, []);
  } finally { ui.dom.window.close(); }
});

test('character and Chocobo controls send persistent stats and precise Chocobo fields', async () => {
  const ui = await setup(richTestState());
  try {
    await ui.navigate('character');
    await ui.fill('[name=hp]', '1100');
    await ui.click('[data-action=apply-character]');
    assert.equal(ui.lastApply().command, 'apply_avatar');
    assert.equal(ui.lastApply().args.edits.hp, 1100);
    await ui.navigate('chocobos');
    await ui.fill('[name=stamina]', '90');
    await ui.click('[data-action=apply-chocobo]');
    assert.equal(ui.lastApply().args.edits.chocoboEdits[0].speed, 40.531433);
    assert.equal(ui.lastApply().args.edits.chocoboEdits[0].index, 0);
    assert.deepEqual(ui.errors, []);
  } finally { ui.dom.window.close(); }
});

test('abilities retain record identity, protected Sigils disable ownership and tree remains read-only', async () => {
  const ui = await setup(richTestState());
  try {
    await ui.navigate('abilities');
    await ui.click('[data-row="3"]');
    await ui.fill('[name=abilityLevel]', '9');
    await ui.click('[data-action=apply-ability]');
    assert.deepEqual(ui.lastApply().args.edits.characterAbilityEdits[0], { recordIndex: 3, fixId: 0x1000200, abilityId: 50, weaponBank: -1, enabled: true, level: 9 });
    await ui.click('[data-tab=sigils]');
    await ui.click('[data-row="5"]');
    assert.equal(ui.q('[data-action=own-sigil]').disabled, true);
    await ui.click('[data-row="4"]');
    await ui.click('[data-action=own-sigil]');
    assert.deepEqual(ui.lastApply().args.edits.sigilEdits, [{ bank: 4, owned: true }]);
    await ui.click('[data-tab=tree]');
    assert.equal(ui.d.querySelectorAll('#content .edit-input').length, 0);
    assert.deepEqual(ui.errors, []);
  } finally { ui.dom.window.close(); }
});

test('a Sigil with a missing bank cannot accidentally edit the valid bank-zero record', async () => {
  const state = richTestState();
  const rows = state.gameplay.abilitiesSigils.sigils;
  rows[0].bank = null;
  rows.push({ ...rows[0], bank: 0, name: 'Valid bank-zero Sigil' });
  const ui = await setup(state);
  try {
    await ui.navigate('abilities');
    await ui.click('[data-tab=sigils]');
    await ui.click('button.row-select[data-row="null"]');
    await ui.click('[data-action=own-sigil]');
    assert.equal(ui.lastApply(), undefined);
    assert.match(ui.q('#message').textContent, /Sigil bank|identity/i);
  } finally { ui.dom.window.close(); }
});

test('inventory search preserves fields and bulk preset includes entire confirmed group', async () => {
  const ui = await setup(richTestState());
  try {
    await ui.navigate('inventory');
    await ui.click('[data-row="11"]');
    await ui.fill('[name=itemQuantity]', '30');
    await ui.fill('#item-search', 'iron');
    assert.equal(ui.q('[name=itemQuantity]').value, '30');
    assert.equal(ui.mock.formDirty, true);
    await ui.click('[data-action=max-inventory]');
    assert.equal(ui.q('#confirm-dialog').open, true);
    assert.match(ui.q('#confirm-description').textContent, /hidden by your search/);
    await ui.click('#confirm-accept');
    const rows = ui.lastApply().args.edits.inventoryEdits;
    assert.equal(rows.length, 2);
    assert.equal(rows.every(x => x.owned && x.quantity === 99), true);
    await ui.navigate('collections');
    await ui.click('[data-row="15"]');
    await ui.fill('[name=itemQuantity]', '2');
    await ui.click('[data-action=apply-item]');
    assert.deepEqual(ui.lastApply().args.edits.collectionEdits, [{ kind: 'treasures', fixId: 15, quantity: 2 }]);
    assert.deepEqual(ui.errors, []);
  } finally { ui.dom.window.close(); }
});

test('database loads through native catalog and filters without exposing edit controls', async () => {
  const ui = await setup(richTestState());
  try {
    await ui.navigate('database'); await ui.click('[data-action=load-catalog]');
    await ui.fill('#database-search', 'Materials');
    assert.match(ui.q('tbody').textContent, /Test catalog item/);
    assert.equal(ui.d.querySelectorAll('#content .edit-input').length, 0);
    await ui.fill('#database-search', 'unmatched');
    assert.match(ui.q('tbody').textContent, /No entries/);
    assert.deepEqual(ui.errors, []);
  } finally { ui.dom.window.close(); }
});

test('unapplied navigation guard preserves input on cancel and resets native dirty flag on discard', async () => {
  const ui = await setup(richTestState());
  try {
    await ui.navigate('currency'); await ui.fill('[name=gil]', '500');
    await ui.click('[data-page=dashboard]');
    assert.equal(ui.q('#confirm-dialog').open, true);
    await ui.click('#confirm-dialog [value=cancel]');
    assert.equal(ui.q('[name=gil]').value, '500');
    assert.equal(ui.mock.formDirty, true);
    await ui.click('[data-page=dashboard]'); await ui.click('#confirm-accept');
    assert.equal(ui.q('#content').classList.contains('page-dashboard'), true);
    assert.equal(ui.mock.formDirty, false);
    assert.deepEqual(ui.errors, []);
  } finally { ui.dom.window.close(); }
});

test('failed Apply retains inputs; busy commands disable navigation; export preserves unapplied inputs and can repeat', async () => {
  const ui = await setup(richTestState());
  try {
    await ui.navigate('currency'); await ui.fill('[name=gil]', '501');
    ui.mock.failApply = true;
    await ui.click('[data-action=apply-currency]');
    assert.match(ui.q('#message').textContent, /Synthetic apply failure/);
    assert.equal(ui.q('[name=gil]').value, '501'); assert.equal(ui.mock.formDirty, true);
    ui.mock.failApply = false; ui.mock.delay = 100;
    await ui.click('[data-action=apply-currency]');
    await wait(() => ui.d.body.classList.contains('is-busy'));
    assert.equal(ui.q('#open-button').disabled, true);
    assert.equal(ui.q('[data-page=weapons]').disabled, true);
    await wait(() => !ui.d.body.classList.contains('is-busy'));
    ui.mock.delay = 0;
    await ui.fill('[name=gil]', '502');
    await ui.click('#export-button');
    assert.equal(ui.q('#confirm-dialog').open, true);
    await ui.click('#confirm-accept');
    assert.match(ui.q('#message').textContent, /Exported 1 modified file/);
    assert.equal(ui.q('[name=gil]').value, '502');
    assert.equal(ui.q('#export-button').disabled, false);
    assert.equal(ui.mock.formDirty, true);
    assert.deepEqual(ui.errors, []);
  } finally { ui.dom.window.close(); }
});

test('loading the matching avatar preserves unapplied values on other editing pages', async () => {
  const ui = await setup(richTestState());
  try {
    await ui.navigate('currency');
    await ui.fill('[name=gil]', '901');
    await ui.click('#avatar-button');
    assert.equal(ui.q('[name=gil]').value, '901');
    assert.equal(ui.mock.calls.find(x => x.command === 'load_avatar').args.characterFormDirty, false);
    assert.equal(ui.mock.formDirty, true);
    assert.match(ui.q('#pending-badge').textContent, /Unapplied/);
  } finally { ui.dom.window.close(); }
});

test('max weapon stats preserves the currently chosen weapon ability instead of silently restoring it', async () => {
  const ui = await setup(richTestState());
  try {
    await ui.navigate('weapons');
    await ui.fill('[name=visibleAbility1]', String(0x01009e27));
    await ui.click('[data-action=max-weapon]');
    await ui.click('#confirm-accept');
    const row = ui.lastApply().args.edits.weaponEdits[0];
    assert.equal(row.ability2, 0x01009e27);
    assert.equal(row.ability1, 0x0105e7ca);
    assert.equal(row.attack, 99999);
  } finally { ui.dom.window.close(); }
});

test('selecting the current item again preserves its draft without a discard dialog', async () => {
  const ui = await setup(richTestState());
  try {
    await ui.navigate('inventory');
    await ui.click('[data-row="11"]');
    await ui.fill('[name=itemQuantity]', '30');
    await ui.click('[data-row="11"]');
    assert.equal(ui.q('#confirm-dialog').open, false);
    assert.equal(ui.q('[name=itemQuantity]').value, '30');
  } finally { ui.dom.window.close(); }
});

test('table cells select records, Apply retains scroll, and filtering identifies a hidden selection', async () => {
  const ui = await setup(richTestState());
  try {
    await ui.navigate('inventory');
    await ui.click('[data-record="11"] td:nth-child(2)');
    assert.match(ui.q('.selection-label').textContent, /iron/);
    assert.equal(ui.q('.table-scroll').tabIndex, 0);
    ui.q('.table-scroll').scrollTop = 210;
    await ui.fill('[name=itemQuantity]', '30');
    await ui.click('[data-action=apply-item]');
    assert.equal(ui.q('.table-scroll').scrollTop, 210);
    assert.equal(ui.q('[name=itemQuantity]').value, '30');
    await ui.fill('#item-search', 'crystal');
    assert.equal(ui.q('#hidden-selection').hidden, false);
    assert.match(ui.q('.selection-label').textContent, /iron/);
    await ui.fill('#item-search', '');
    assert.equal(ui.q('#hidden-selection').hidden, true);
  } finally { ui.dom.window.close(); }
});

test('unowned inventory shows zero and toggling ownership preserves the user quantity draft', async () => {
  const ui = await setup(richTestState());
  try {
    await ui.navigate('inventory');
    await ui.click('[data-row="12"]');
    assert.equal(ui.q('[name=itemQuantity]').value, '0');
    assert.equal(ui.q('[name=itemQuantity]').disabled, true);
    await ui.click('[name=itemOwned]');
    assert.equal(ui.q('[name=itemQuantity]').disabled, false);
    assert.equal(ui.q('[name=itemQuantity]').value, '99');
    await ui.fill('[name=itemQuantity]', '20');
    await ui.click('[name=itemOwned]');
    assert.equal(ui.q('[name=itemQuantity]').value, '0');
    await ui.click('[name=itemOwned]');
    assert.equal(ui.q('[name=itemQuantity]').value, '20');
    await ui.click('[data-action=apply-item]');
    assert.deepEqual(ui.lastApply().args.edits.inventoryEdits, [{ kind: 'materials', fixId: 12, owned: true, quantity: 20 }]);
  } finally { ui.dom.window.close(); }
});

test('cancelled native open, avatar and export dialogs retain the current draft and pending state', async () => {
  const ui = await setup(richTestState());
  try {
    await ui.navigate('currency');
    await ui.fill('[name=gil]', '700');
    await ui.click('[data-action=apply-currency]');
    await ui.fill('[name=gil]', '701');
    ui.mock.cancelOpen = true;
    await ui.click('#open-button');
    assert.equal(ui.q('[name=gil]').value, '701');
    ui.mock.cancelAvatar = true;
    await ui.click('#avatar-button');
    assert.equal(ui.q('[name=gil]').value, '701');
    ui.mock.cancelExport = true;
    await ui.click('#export-button');
    await ui.click('#confirm-accept');
    assert.equal(ui.q('[name=gil]').value, '701');
    assert.equal(ui.mock.formDirty, true);
    assert.deepEqual(ui.mock.state.dirty, ['gameplay0']);
    assert.match(ui.q('#pending-badge').textContent, /Unapplied.*1 to export/);
    assert.equal(ui.q('#main').getAttribute('aria-busy'), 'false');
    assert.deepEqual(ui.errors, []);
  } finally { ui.dom.window.close(); }
});

test('character-file replacement reports a character draft and does not reset it when cancelled', async () => {
  const ui = await setup(richTestState());
  try {
    await ui.navigate('character');
    await ui.fill('[name=hp]', '1101');
    ui.mock.cancelAvatar = true;
    await ui.click('#avatar-button');
    assert.equal(ui.mock.calls.find(x => x.command === 'load_avatar').args.characterFormDirty, true);
    assert.equal(ui.q('[name=hp]').value, '1101');
    assert.equal(ui.mock.formDirty, true);
  } finally { ui.dom.window.close(); }
});

test('empty groups disable bulk editing and incomplete weapon records remain unavailable', async () => {
  const state = richTestState();
  state.gameplay.inventoryGroups[0].entries = [];
  state.gameplay.weapons[0].statusAdjust = [1, 2, 3];
  const ui = await setup(state);
  try {
    await ui.navigate('inventory');
    assert.equal(ui.q('[data-action=max-inventory]').disabled, true);
    await ui.navigate('weapons');
    assert.match(ui.q('#content').textContent, /Weapon data is incomplete/);
    assert.equal(ui.d.querySelector('[data-action=apply-weapon]'), null);
    assert.equal(ui.lastApply(), undefined);
    assert.deepEqual(ui.errors, []);
  } finally { ui.dom.window.close(); }
});

test('actual Go-produced synthetic summaries render nullable structures', { skip: !process.env.FFXV_UI_FIXTURE_DIR }, async () => {
  const fixture = { ...richTestState(), gameplay: JSON.parse(await readFile(join(process.env.FFXV_UI_FIXTURE_DIR, 'gameplay0-summary.json'), 'utf8')),
    avatar: JSON.parse(await readFile(join(process.env.FFXV_UI_FIXTURE_DIR, 'avatar0-summary.json'), 'utf8')) };
  const ui = await setup(fixture);
  try {
    for (const id of ['dashboard', 'currency', 'character', 'chocobos', 'weapons', 'abilities', 'collections', 'inventory']) await ui.navigate(id);
    await ui.navigate('weapons');
    assert.match(ui.q('#content').textContent, /No active-player weapons/);
    assert.deepEqual(ui.errors, []);
  } finally { ui.dom.window.close(); }
});
