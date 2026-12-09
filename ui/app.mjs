import { array, hex, integer, weaponChoices, weaponAbilityChoices, weaponValues, weaponPayload, maxWeaponPayload,
  characterPayload, maxCharacter, chocoboPayload, chocoboName, abilityPayload, inventoryPayload,
  collectionPayload, sigilPayload, filterRows } from './logic.mjs';

const $ = selector => document.querySelector(selector);
const h = value => String(value ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');
const number = value => value == null ? '—' : Number(value).toLocaleString();
const native = () => window.__TAURI__?.core?.invoke;
const icons = {
  dashboard: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
  currency: '<circle cx="9" cy="9" r="6"/><path d="M7 7h3a1 1 0 0 1 0 2H8a1 1 0 0 0 0 2h3M9 5v8M15 10a6 6 0 1 1-5 5"/>',
  character: '<circle cx="12" cy="7" r="4"/><path d="M4 21v-2a8 8 0 0 1 16 0v2"/>',
  chocobos: '<path d="M6 18c-2-1-3-4-1-6l4-3 2-5 3 1 1 3 5 2-5 2-1 6M8 18l-1 4M13 18l1 4M10 4l1-2 3 3"/><circle cx="13" cy="8" r=".6"/>',
  weapons: '<path d="m5 19 3-3M3 21l2-2M7 13l4 4M9 15 20 4l-1 6-8 7M4 4l6 1 3 3M4 4l1 6 3 3M16 16l5 5M13 17l4-4"/>',
  abilities: '<path d="m12 2 3 6 7 1-5 5 1 7-6-3-6 3 1-7-5-5 7-1z"/>',
  collections: '<path d="M4 5h16v15H4zM8 5V3h8v2M8 10h8M8 14h5"/>',
  inventory: '<path d="m3 7 9-4 9 4v12l-9 3-9-3zM3 7l9 4 9-4M12 11v11M7 5l10 4"/>',
  database: '<ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v14c0 4 16 4 16 0V5M4 12c0 4 16 4 16 0"/>',
};
const svg = name => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[name] || icons.dashboard}</svg>`;
const pages = {
  dashboard: ['Dashboard', 'YOUR SAVE, AT A GLANCE', 'Your Glaive, save health, and recent changes.'],
  currency: ['Gil + kW', 'CURRENCY & POWER', 'Set your Gil and COMRADES power.'],
  character: ['Character', 'PERSISTENT GLAIVE STATS', 'Edit the base stats in the matching avatar0 save.'],
  chocobos: ['Chocobos', 'YOUR REGISTERED CHOCOBOS', 'Adjust an existing Chocobo’s level and performance.'],
  weapons: ['Player weapons', 'THE ACTIVE GLAIVE’S ARSENAL', 'Edit an owned weapon instance and its verified abilities.'],
  abilities: ['Abilities & Sigils', 'CHARACTER PROGRESSION', 'Edit initialized abilities and verified Sigil ownership.'],
  collections: ['Collections', 'TREASURES & UNLOCKS', 'Browse treasures, barter items, phrasebooks, clothing, and key items.'],
  inventory: ['Inventory', 'MATERIALS & CONSUMABLES', 'Edit verified quantities and item ownership.'],
  database: ['Database', 'READ-ONLY REFERENCE', 'Search the item, equipment, and ability catalog.'],
  about: ['About & help', 'FFXV COMRADES SAVE EDITOR', 'A Rust/Tauri interface with the original v1.8.3 save engine.'],
};
let page = 'dashboard';
let state = { backendReady: false, backendVersion: '', backendError: null, gameplay: null, avatar: null, dirty: [], canExport: false, lastVerification: null, notice: null };
let busy = false, formDirty = false, baseline = '', selected = {}, catalogRows = null;
let confirmationPending = false;
let renderedContext = '';
const fmtKind = kind => String(kind ?? '').replaceAll('_', ' ');

function setFormDirty(value) {
  if (formDirty === value) return;
  formDirty = value;
  if (native()) native()('set_form_dirty', { dirty: value }).catch(error => report(`Could not update the edit guard: ${error}`));
  chrome();
}
const snapshot = () => JSON.stringify([...document.querySelectorAll('#content .edit-input')].map(el => [el.name, el.type === 'checkbox' ? el.checked : el.value]));
function observeEdits() { setFormDirty(snapshot() !== baseline); }
function resetBaseline() { baseline = snapshot(); setFormDirty(false); }
function report(message, tone = 'error') {
  const el = $('#message');
  el.textContent = String(message);
  el.className = `message ${tone}`;
  el.setAttribute('role', tone === 'error' ? 'alert' : 'status');
  el.hidden = false;
}
function clearMessage() { $('#message').hidden = true; }
async function confirm(title, message, accept = 'Continue') {
  if (confirmationPending) return false;
  confirmationPending = true;
  const dialog = $('#confirm-dialog');
  $('#confirm-title').textContent = title;
  $('#confirm-description').textContent = message;
  $('#confirm-accept').textContent = accept;
  dialog.returnValue = 'cancel';
  return new Promise(resolve => {
    dialog.addEventListener('close', () => { confirmationPending = false; resolve(dialog.returnValue === 'accept'); }, { once: true });
    dialog.showModal();
  });
}
async function discardInputs() {
  return !formDirty || await confirm('Discard unapplied changes?', 'The values you changed on this page have not been applied. Applied changes on other pages will stay in your working copy.', 'Discard changes');
}
function setBusy(value, label = '') {
  busy = value;
  document.body.classList.toggle('is-busy', value);
  $('#main').setAttribute('aria-busy', String(value));
  $('#content').setAttribute('aria-busy', String(value));
  document.querySelectorAll('#app button, #app input, #app select').forEach(el => {
    if (value) { el.dataset.wasDisabled = String(el.disabled); el.disabled = true; }
    else if ('wasDisabled' in el.dataset) { el.disabled = el.dataset.wasDisabled === 'true'; delete el.dataset.wasDisabled; }
  });
  if (label) $('#status-text').textContent = label;
  chrome();
}
async function call(command, args, label) {
  if (busy) return null;
  if (!native()) { report('Open the built desktop application to use the save engine. This browser view cannot open or edit save files.'); return null; }
  setBusy(true, label || 'Working…');
  try { return await native()(command, args || {}); }
  catch (error) { report(error?.message || String(error)); return null; }
  finally { setBusy(false); }
}
function adopt(next, rerender = true) {
  if (!next) return;
  state = { ...state, ...next };
  if (rerender) render(); else chrome();
  if (next.notice) report(next.notice, 'info');
}
async function apply(edits, avatar = false) {
  const next = await call(avatar ? 'apply_avatar' : 'apply_gameplay', { edits }, 'Applying and verifying changes…');
  if (next) {
    clearMessage();
    adopt(next);
    if (!next.notice) report('Changes applied to the working copy. Choose Export saves to write them to your output folder.', 'success');
  }
}
function fields() {
  return Object.fromEntries([...document.querySelectorAll('#content .edit-input')].map(el => [el.name, el.type === 'checkbox' ? el.checked : el.value]));
}
function setFields(values) {
  for (const [key, value] of Object.entries(values)) {
    const el = [...document.querySelectorAll('#content .edit-input')].find(el => el.name === key);
    if (el) { if (el.type === 'checkbox') el.checked = Boolean(value); else el.value = String(value); }
  }
  observeEdits();
}
function field(key, label, value, min, max, options = {}) {
  const range = options.note || `${number(min)} – ${number(max)}`;
  return `<label class="field ${options.className || ''}"><span>${h(label)}</span><input class="edit-input" name="${h(key)}" type="number" value="${h(value)}" min="${min}" max="${max}" step="${options.step || '1'}" inputmode="${options.step ? 'decimal' : 'numeric'}" aria-label="${h(label)}"><small>${h(range)}</small></label>`;
}
const button = (action, label, className = '', disabled = false) => `<button type="button" class="button ${className}" data-action="${action}"${disabled ? ' disabled' : ''}>${label}</button>`;
const box = (title, content, className = '') => `<section class="panel ${className}"><h2>${title}</h2>${content}</section>`;
const empty = (title, description, action = '') => `<section class="empty-state"><div class="empty-emblem">${svg(page)}</div><h2>${h(title)}</h2><p>${h(description)}</p>${action}</section>`;
const optionsHTML = (choices, chosen) => choices.map(x => `<option value="${h(x.id)}"${String(x.id) === String(chosen) ? ' selected' : ''}>${h(x.label)}</option>`).join('');
function chooser(name, title, choices, chosen) {
  return `<div class="chooser"><label for="${name}">${h(title)}</label><select id="${name}" data-choice="${name}" aria-label="${h(title)}">${optionsHTML(choices, chosen)}</select><span class="muted">${choices.length.toLocaleString()} ${choices.length === 1 ? 'record' : 'records'}</span></div>`;
}
function activeRecord(choices, key) {
  const chosen = choices.find(x => String(x.id) === String(selected[key])) || choices[0];
  if (chosen) selected[key] = String(chosen.id);
  return chosen?.record;
}
function table(headers, rows, identity, selectedId, clickable = true) {
  const html = rows.map(row => {
    const id = String(identity(row.record));
    const cells = row.cells.map((cell, i) => `<td>${i === 0 && clickable ? `<button type="button" class="row-select" data-row="${h(id)}">${h(cell)}</button>` : h(cell)}</td>`).join('');
    return `<tr${clickable ? ` data-record="${h(id)}" aria-selected="${id === String(selectedId)}"` : ''}>${cells}</tr>`;
  }).join('');
  return `<div class="table-scroll" tabindex="0" role="region" aria-label="${h(pages[page][0])} records"><table><thead><tr>${headers.map(x => `<th scope="col">${h(x)}</th>`).join('')}</tr></thead><tbody>${html || `<tr><td class="no-results" colspan="${headers.length}">No entries match this view.</td></tr>`}</tbody></table></div>`;
}

function chrome() {
  const g = state.gameplay, pending = array(state.dirty);
  $('#save-name').textContent = g?.avatarName || (g ? 'COMRADES save' : 'No save loaded');
  $('#save-name').title = g?.sourcePath || g?.avatarName || 'No save loaded';
  $('#save-avatar').textContent = (g?.avatarName || 'C').slice(0, 1).toUpperCase();
  $('#save-detail').textContent = g ? `gameplay0 loaded${state.avatar ? ' · avatar0 loaded' : ' · avatar0 not loaded'}` : 'Open gameplay0.save to begin';
  $('#open-button').disabled = busy || !state.backendReady;
  $('#avatar-button').disabled = busy || !state.backendReady || !g;
  $('#export-button').disabled = busy || !(state.canExport || pending.length);
  const badge = $('#pending-badge');
  badge.textContent = formDirty ? `Unapplied changes${pending.length ? ` · ${pending.length} to export` : ''}` : pending.length ? `${pending.length} file${pending.length === 1 ? '' : 's'} to export` : g ? 'No pending changes' : 'No changes';
  badge.title = [formDirty ? 'The values currently shown in the edit fields have not been applied.' : '', pending.length ? `Applied changes awaiting export: ${pending.join(', ')}.` : ''].filter(Boolean).join(' ');
  badge.className = `badge ${formDirty || pending.length ? 'warning' : 'neutral'}`;
  const status = $('#backend-status');
  status.innerHTML = `<i class="dot ${state.backendReady ? 'ready' : 'error'}"></i>${state.backendReady ? 'Save engine ready' : 'Save engine unavailable'}`;
  status.title = state.backendReady ? `ForgeCore ${state.backendVersion}` : (state.backendError || 'Desktop runtime required');
  if (!busy) $('#status-text').textContent = formDirty ? 'Apply your field changes to the working copy' : pending.length ? `Ready to export ${pending.join(' + ')}` : g ? 'Working copy ready' : 'Ready when you are';
  const verification = state.lastVerification;
  $('#verification-status').textContent = verification ? `Last apply: ${verification.result || 'UNKNOWN'}` : '';
  $('#verification-status').className = verification?.result === 'PASS' ? 'good' : '';
  document.title = `${formDirty || pending.length ? '* ' : ''}FFXV COMRADES Save Editor`;
}
function dashboard() {
  const g = state.gameplay;
  if (!g) return `<section class="welcome"><div class="welcome-mark">XV</div><span class="small-caps">WELCOME BACK, GLAIVE</span><h2>Your next chapter<br>starts here.</h2><p>Open your COMRADES gameplay0.save.<br>Keep its matching avatar0.save beside it for character stats.</p>${button('open', 'Open a save', 'primary', !state.backendReady)}<div class="welcome-steps"><span><b>01</b> Open your save</span><span><b>02</b> Edit &amp; apply</span><span><b>03</b> Export saves</span></div></section>`;
  const cards = [['Gil', number(g.gil), 'Currency'], ['kW', number(g.kw), 'Power'], ['Save health', g.health?.status || 'UNKNOWN', g.health?.confidence || ''], ['Save set', state.avatar ? '2 files' : '1 file', state.avatar ? 'gameplay0 + avatar0' : 'gameplay0']];
  const char = g.character || {};
  const stats = [['Level', `${number(char.level)} / ${number(char.levelMax)}`], ['HP', `${number(char.hp)} / ${number(char.hpMax)}`], ['MP', `${number(char.mp)} / ${number(char.mpMax)}`], ['Strength', number(char.strength)], ['Vitality', number(char.vitality)], ['Magic', number(char.magic)], ['Spirit', number(char.spirit)], ['Critical', number(char.critical)]];
  const health = g.health || {};
  return `<div class="stat-cards">${cards.map(([label, value, note]) => `<div class="stat-card"><span>${h(label)}</span><strong>${h(value)}</strong><small>${h(note)}</small></div>`).join('')}</div>
    ${box('Active Glaive', `<div class="read-stats">${stats.map(([label, value]) => `<div><span>${h(label)}</span><strong>${h(value)}</strong></div>`).join('')}</div><p class="hint">These gameplay0 totals include equipment. Persistent base stats are edited under Character.</p>`)}
    ${box('Save validation', `<p class="hint">${h(health.summary || 'No validation details were returned.')}</p><div class="health-checks">${array(health.checks).map(x => `<div><span class="badge ${x.status === 'PASS' ? 'success' : 'neutral'}">${h(x.status)}</span><strong>${h(x.name)}</strong><p>${h(x.detail)}</p></div>`).join('')}</div>`, 'grow')}`;
}
function currency() {
  const g = state.gameplay;
  return box('Currency & power', `<div class="field-grid cols-2">${field('gil', 'Gil', g.gil ?? '', 0, 999999999)}${g.kw == null ? '<div class="inline-empty"><strong>kW unavailable</strong><p>This save does not expose a verified kW field.</p></div>' : field('kw', 'kW', g.kw, 0, 2147483647)}</div><div class="actions">${button('apply-currency', 'Apply changes', 'primary')}${button('max-currency', 'Max preset', 'gold')}${button('reload', 'Reload values', 'subtle')}</div>`)
    + `<div class="tip"><strong>Apply, then export.</strong><p>Apply updates your working copy. Export saves writes your changes to a separate folder you choose.</p></div>`;
}
function character() {
  const c = state.avatar;
  if (!c) return empty('Load the matching avatar0.save', 'Persistent Glaive base stats live in avatar0. Choose the avatar0 from the same save set as your gameplay0.', button('load-avatar', 'Load avatar0', 'primary'));
  const specs = [['hp', 'HP', 0, 9999999], ['hpMax', 'Max HP', 1, 9999999], ['mp', 'MP', 0, 9999999], ['mpMax', 'Max MP', 1, 9999999], ['level', 'Level', 1, c.levelMax ?? 99], ['strength', 'Strength', 0, 999999], ['vitality', 'Vitality', 0, 999999], ['magic', 'Magic', 0, 999999], ['spirit', 'Spirit', 0, 999999], ['critical', 'Critical', 0, 999999]];
  const total = state.gameplay.character || {};
  return box('Persistent base stats', `<div class="field-grid cols-5">${specs.map(([k, label, lo, hi]) => field(k, label, c[k] ?? '', lo, hi)).join('')}</div><div class="actions">${button('apply-character', 'Apply character', 'primary')}${button('max-character', 'Max preset', 'gold')}${button('reload', 'Reload values', 'subtle')}</div>`)
    + box('Current gameplay0 totals', `<div class="read-stats compact">${['hp', 'mp', 'strength', 'vitality', 'magic', 'spirit'].map(k => `<div><span>${h({ hp: 'HP', mp: 'MP' }[k] || (k[0].toUpperCase() + k.slice(1)))}</span><strong>${number(total[k])}</strong></div>`).join('')}</div><p class="hint">The game recalculates these totals from base stats and equipped items.</p>`);
}
function chocobos() {
  const choices = array(state.gameplay.chocobos).map(c => ({ id: String(c.index), label: `${chocoboName(c)} · #${Number(c.index) + 1}`, record: c }));
  const c = activeRecord(choices, 'chocobo');
  if (!c) return empty('No registered Chocobos found', 'This save contains no registered Chocobo records. The editor edits existing records; it does not add or register a Chocobo.');
  return chooser('chocobo', 'Chocobo', choices, selected.chocobo)
    + box('Level', `<div class="field-grid cols-4">${[['level', 'Current level', 1, 999], ['levelCap', 'Level cap', 1, 999], ['limitMaxLevel', 'Limit max level', 1, 999], ['skillLevel', 'Skill level', 0, 999]].map(([k, l, lo, hi]) => field(k, l, c[k], lo, hi)).join('')}</div>`)
    + box('Performance', `<div class="field-grid cols-4">${field('stamina', 'Stamina', c.stamina, 0, 9999)}${field('jump', 'Jump', c.jump, 0, 9999)}${field('speed', 'Top speed', c.speed, 0, 999.9, { step: 'any', note: 'mph · 0 – 999.9' })}${field('injuryPercent', 'Injury', c.injuryPercent, 0, 100, { note: 'Percent · 0 – 100' })}</div>`)
    + `<div class="actions">${button('apply-chocobo', 'Apply Chocobo', 'primary')}${button('max-chocobo', 'Max preset', 'gold')}${button('reload', 'Reload values', 'subtle')}</div><p class="hint">${h(chocoboName(c))} · Rarity ${h(c.rarity)} · Color ${h(c.color)} · Injured: ${c.isInjured ? 'Yes' : 'No'}. Identity, training data, and injury flags are preserved.</p>`;
}
function weapons() {
  const choices = weaponChoices(state.gameplay), w = activeRecord(choices, 'weapon');
  if (!w) return empty('No active-player weapons found', 'No initialized owned weapon available to the active Glaive was found in this save.');
  let v;
  try { v = weaponValues(w); }
  catch (error) { return chooser('weapon', 'Weapon instance', choices, selected.weapon) + empty('Weapon data is incomplete', error.message); }
  const warnings = [['vitality', 50], ['critical', 100], ['recoverMp', 9999], ['slotCount', 2]].filter(([k, hi]) => w[k] < 0 || w[k] > hi);
  return chooser('weapon', 'Weapon instance', choices, selected.weapon)
    + `<div class="field-grid cols-3 weapon-primary">${field('level', 'Current level', v.level, 1, 9999)}${field('levelCap', 'Level cap', v.levelCap, 1, 9999)}${field('attack', 'Attack', v.attack, 0, 99999)}</div>`
    + box('Stat bonuses', `<div class="field-grid cols-6">${[['hpBonus', 'HP'], ['mpBonus', 'MP'], ['strength', 'Strength'], ['vitalityBonus', 'Vitality'], ['magic', 'Magic'], ['spirit', 'Spirit']].map(([k, label]) => field(k, label, v[k], -9999, 9999)).join('')}</div>`, 'compact-panel')
    + box('Resistances', `<div class="field-grid cols-5">${['shot', 'fire', 'ice', 'lightning', 'dark'].map(k => field(k, k[0].toUpperCase() + k.slice(1), v[k], -100, 100, { note: '−100 – 100%' })).join('')}</div>`, 'compact-panel')
    + box('Weapon abilities', `<div class="field-grid cols-2">${[1, 2].map(slot => `<label class="field"><span>Ability ${slot} <small>(${slot === 1 ? 'left' : 'right'} in game)</small></span><select class="edit-input" name="visibleAbility${slot}">${optionsHTML(weaponAbilityChoices(w, slot).map(x => ({ id: x.id, label: x.name })), v[`visibleAbility${slot}`])}</select></label>`).join('')}</div><p class="hint">Verified names and each slot’s current ID are available. Current unmapped abilities remain unchanged unless replaced by a verified choice.</p>`, 'compact-panel')
    + `<div class="actions">${button('apply-weapon', 'Apply weapon', 'primary')}${button('max-weapon', 'Max all stats', 'gold')}${button('reload', 'Reload values', 'subtle')}<span class="record-note">${h(w.fixIdHex || hex(w.fixId))} · instance ${h(w.bank)}</span></div>${warnings.length ? '<p class="hint warn">Legacy hidden values are outside valid ranges. Apply will normalize those values using the original editor’s limits.</p>' : ''}`;
}
function abilities() {
  const a = state.gameplay.abilitiesSigils || {}, tab = selected.abilityTab || 'character';
  const tabs = `<div class="tabs" role="tablist" aria-label="Ability sections">${[['character', 'Character abilities'], ['sigils', 'Sigils'], ['tree', 'Ability tree']].map(([id, label]) => `<button type="button" role="tab" aria-selected="${tab === id}" data-tab="${id}">${label}</button>`).join('')}</div>`;
  if (tab === 'tree') return tabs + `<p class="hint">${h(a.abilityTree?.note || 'The ability-tree structure is read-only.')}</p>`
    + table(['Enabled FixID', 'Bank'], array(a.abilityTree?.enabled).map(x => ({ record: x, cells: [x.fixIdHex || hex(x.fixId), x.bankNumber] })), x => x.fixId, null, false);
  if (tab === 'sigils') {
    const rows = array(a.sigils), choice = rows.find(x => String(x.bank) === selected.sigil);
    return tabs + table(['Sigil', 'Owned', 'Writable', 'FixID'], rows.map(x => ({ record: x, cells: [x.name, x.owned ? 'Yes' : 'No', x.writable ? 'Yes' : 'No', x.fixIdHex] })), x => x.bank, selected.sigil)
      + `<div class="table-actions"><span class="selection-label">${h(choice?.name || 'Select a Sigil')}</span>${button('own-sigil', 'Set owned', 'primary', !choice || !choice.writable)}${button('remove-sigil', 'Set not owned', '', !choice)}<span class="hint">Uninitialized records remain protected.</span></div>`;
  }
  const rows = array(a.characterAbilities), choice = rows.find(x => String(x.recordIndex) === selected.ability);
  return tabs + table(['Ability', 'Level', 'Enabled', 'FixID'], rows.map(x => ({ record: x, cells: [x.name, x.level, x.enabled ? 'Yes' : 'No', x.fixIdHex] })), x => x.recordIndex, selected.ability)
    + `<div class="table-actions"><span class="selection-label">${h(choice?.name || 'Select an ability')}</span><label class="inline-field">Level <input name="abilityLevel" class="edit-input small-input" type="number" min="0" max="99" value="${choice?.level ?? 1}"${!choice ? ' disabled' : ''}></label><label class="check"><input type="checkbox" name="abilityEnabled" class="edit-input"${choice?.enabled ? ' checked' : ''}${!choice ? ' disabled' : ''}> Enabled</label>${button('apply-ability', 'Apply selected', 'primary', !choice)}</div>`;
}
function currentGroup(kind = page) {
  const groups = array(state.gameplay?.[kind === 'inventory' ? 'inventoryGroups' : 'collections']);
  const g = groups.find(x => x.kind === selected[`${kind}Group`]) || groups[0];
  if (g) selected[`${kind}Group`] = g.kind;
  return g;
}
function itemPage(inventory = false) {
  const kind = inventory ? 'inventory' : 'collections', groups = array(state.gameplay[inventory ? 'inventoryGroups' : 'collections']), group = currentGroup(kind);
  if (!group) return empty(`No ${kind} groups found`, 'The loaded save did not return any supported groups.');
  const query = selected[`${kind}Query`] || '', filtered = filterRows(group.entries, query);
  const choice = array(group.entries).find(x => String(x.fixId) === selected[`${kind}Item`]);
  const qty = inventory && choice && !choice.owned ? 0 : choice?.quantity > 0 ? choice.quantity : group.recommendedQuantity || (inventory ? 99 : 1);
  const hiddenSelection = choice && !filtered.some(x => x.fixId === choice.fixId);
  const controls = `<div class="list-toolbar"><label>Group <select data-choice="${kind}Group">${optionsHTML(groups.map(g => ({ id: g.kind, label: fmtKind(g.kind) })), group.kind)}</select></label><label class="search-field"><span class="sr-only">Search items</span><input id="item-search" type="search" placeholder="Search name or ID…" value="${h(query)}"></label>${button(inventory ? 'max-inventory' : 'all-collections', inventory ? 'Max group' : 'Add all in group', 'gold', !array(group.entries).length)}<span class="result-count">${number(filtered.length)} items</span></div>`;
  return controls + table(['Item', 'Quantity', 'Owned', 'FixID'], filtered.map(x => ({ record: x, cells: [x.name, x.quantity, x.owned ? 'Yes' : 'No', x.fixIdHex] })), x => x.fixId, selected[`${kind}Item`])
    + `<div class="table-actions"><span class="selection-label">${h(choice?.name || 'Select an item')}</span>${inventory ? `<label class="check"><input name="itemOwned" class="edit-input" type="checkbox"${choice?.owned ? ' checked' : ''}${!choice ? ' disabled' : ''}> Owned</label>` : ''}<label class="inline-field">Quantity <input name="itemQuantity" class="edit-input small-input" type="number" min="1" max="99" value="${h(qty)}"${!choice || (inventory && !choice.owned) ? ' disabled' : ''}></label>${button('apply-item', 'Apply selected', 'primary', !choice)}<span id="hidden-selection" class="hint selected-hidden" role="status"${hiddenSelection ? '' : ' hidden'}>Selected item is hidden by your search.</span></div>`;
}
function syncInventoryQuantity() {
  if (page !== 'inventory') return;
  const owned = $('#content [name=itemOwned]'), quantity = $('#content [name=itemQuantity]');
  if (!owned || !quantity || owned.disabled) return;
  if (!owned.checked && !quantity.disabled) {
    quantity.dataset.ownedQuantity = quantity.value;
    quantity.value = '0';
    quantity.disabled = true;
  } else if (owned.checked && quantity.disabled) {
    quantity.value = quantity.dataset.ownedQuantity || String(currentGroup()?.recommendedQuantity || 99);
    quantity.disabled = false;
  }
}
function database() {
  if (!state.backendReady) return empty('Save engine required', 'The catalog is supplied by the bundled save engine. Open the complete desktop application to browse it.');
  if (!catalogRows) return empty('Browse the catalog', 'Load the reference database to search item, equipment, and ability records.', button('load-catalog', 'Load database', 'primary'));
  const query = selected.databaseQuery || '', matched = filterRows(catalogRows, query), limit = 1000;
  return `<div class="list-toolbar"><label class="search-field grow"><span class="sr-only">Search database</span><input id="database-search" type="search" placeholder="Search name, category, or FixID…" value="${h(query)}"></label><span class="result-count">${number(matched.length)} matches${matched.length > limit ? ' · first 1,000 shown' : ''}</span></div>`
    + table(['Name', 'Kind', 'Category', 'FixID', 'Bank'], matched.slice(0, limit).map(x => ({ record: x, cells: [x.name, x.kind, x.category, x.fixIdHex, x.bank] })), x => x.fixId, null, false);
}
function about() {
  return `<div class="help-grid">${box('Open → Apply → Export saves', '<ol class="help-steps"><li>Keep a backup of your original save set.</li><li>Open <code>gameplay0.save</code>. Keep the matching <code>avatar0.save</code> beside it for character stats.</li><li>Edit a page, then select <strong>Apply</strong>.</li><li>Choose <strong>Export saves</strong> to write the modified files to a separate folder.</li></ol>')}
    ${box('Working copies & exports', '<p>The desktop workflow works on copies and retains pending edits until export. Applied changes survive navigation between pages. A badge distinguishes unapplied fields from files awaiting export.</p><p>Choose a separate destination folder for export. Existing destination files are backed up; original input folders stay protected. Prepared outputs can be exported again.</p>')}
    ${box('Supported inputs', '<p>Open individual COMRADES save files. The save engine accepts supported game-encrypted files and supported plaintext. A PlayStation save container or ZIP must be extracted separately.</p><p>A plaintext input needs its matching <code>.ffxvmeta.json</code> for re-encryption. A plaintext-only export is not automatically ready for console import.</p>')}
    ${box('About this conversion', `<p>Rust manages the desktop commands and save session. Tauri renders the interface. The original v1.8.3 Go save engine preserves the existing save mappings.</p><p>No Python is needed to run the built application. Engine: <strong>${h(state.backendVersion || 'unavailable')}</strong>.</p><p class="hint">Save verification checks file structure and expected changes. It does not prove every extreme value works in game.</p>`)}</div>`;
}
function render() {
  const oldScroll = $('#content .table-scroll')?.scrollTop || 0;
  const oldContentScroll = $('#content').scrollTop;
  const [title, kicker, description] = pages[page];
  $('#page-title').textContent = title;
  $('#page-kicker').textContent = kicker;
  $('#page-description').textContent = description;
  document.querySelectorAll('[data-page]').forEach(el => { el.classList.toggle('active', el.dataset.page === page); el.setAttribute('aria-current', el.dataset.page === page ? 'page' : 'false'); });
  $('#about-button').classList.toggle('active', page === 'about');
  const content = $('#content');
  content.className = `content page-${page}`;
  if (!state.gameplay && !['dashboard', 'database', 'about'].includes(page)) content.innerHTML = empty('Open a COMRADES save first', 'Start with gameplay0.save. The editor will look for the matching avatar0.save in the same folder.', button('open', 'Open save', 'primary', !state.backendReady));
  else content.innerHTML = ({ dashboard, currency, character, chocobos, weapons, abilities, collections: () => itemPage(false), inventory: () => itemPage(true), database, about })[page]();
  const nextContext = `${page}:${page === 'abilities' ? selected.abilityTab || 'character' : ['inventory', 'collections'].includes(page) ? selected[`${page}Group`] || '' : ''}`;
  if (nextContext === renderedContext) {
    content.scrollTop = oldContentScroll;
    const scroll = $('#content .table-scroll');
    if (scroll) scroll.scrollTop = oldScroll;
  } else content.scrollTop = 0;
  renderedContext = nextContext;
  resetBaseline();
  chrome();
}

async function changePage(next) {
  if (busy || page === next || !(await discardInputs())) return;
  page = next;
  clearMessage();
  render();
  $('#page-title').focus?.();
}
async function openGameplay() {
  if (busy || confirmationPending) return;
  if (!native()) return call('open_gameplay');
  await native()('set_form_dirty', { dirty: formDirty });
  const next = await call('open_gameplay', {}, 'Opening and checking save files…');
  if (next) { selected = {}; clearMessage(); adopt(next); }
}
async function loadAvatar() {
  if (busy || confirmationPending) return;
  if (!native()) return call('load_avatar');
  const preserveInputs = formDirty && page !== 'character';
  await native()('set_form_dirty', { dirty: formDirty });
  const next = await call('load_avatar', { characterFormDirty: page === 'character' && formDirty }, 'Opening matching avatar…');
  if (next) {
    clearMessage(); adopt(next, !preserveInputs);
    // Loading avatar0 must not clear a draft on an unrelated editor page.
    // Synchronize even when formDirty did not change during this operation.
    await native()('set_form_dirty', { dirty: formDirty });
  }
}
async function exportFiles() {
  if (busy || confirmationPending) return;
  if (formDirty && !(await confirm('Export previously applied changes?', 'Your current field changes have not been applied. Export saves will write only the changes you applied earlier. Your typed values will remain on this page.', 'Export applied changes'))) return;
  const preserveInputs = formDirty;
  const result = await call('export_saves', {}, 'Exporting edited files…');
  if (result) {
    adopt(result.status || result.session || result, !preserveInputs);
    const files = array(result.files), backups = array(result.backups);
    report(`Exported ${files.length} modified file${files.length === 1 ? '' : 's'}.${backups.length ? ` Created ${backups.length} backup${backups.length === 1 ? '' : 's'}.` : ''}${files.length ? `\n${files.map(x => typeof x === 'string' ? x : x.path || x.name || '').join('\n')}` : ''}`, 'success');
  }
}

async function action(name) {
  if (busy) return;
  const f = fields(), g = state.gameplay;
  switch (name) {
    case 'open': return openGameplay();
    case 'load-avatar': return loadAvatar();
    case 'reload': if (await discardInputs()) render(); return;
    case 'apply-currency': {
      const edits = { gil: integer(f.gil, 'Gil', 0, 999999999) };
      if (g.kw != null) edits.kw = integer(f.kw, 'kW', 0, 2147483647);
      return apply(edits);
    }
    case 'max-currency': if (await confirm('Use the maximum currency preset?', 'Set Gil to 999,999,999 and available kW to 2,147,483,647? Choose Apply afterwards to commit these values.', 'Use preset')) setFields({ gil: 999999999, kw: 2147483647 }); return;
    case 'apply-character': return apply(characterPayload(f, state.avatar), true);
    case 'max-character': if (await confirm('Use the character max preset?', 'Set HP to 99,999; MP and base stats to 9,999; and level to this avatar’s level cap? Choose Apply afterwards.', 'Use preset')) setFields(maxCharacter(state.avatar)); return;
    case 'apply-chocobo': return apply({ chocoboEdits: [chocoboPayload(array(g.chocobos).find(x => String(x.index) === selected.chocobo), f)] });
    case 'max-chocobo': if (await confirm('Use the Chocobo max preset?', 'Set level and caps to 99, stamina and jump to 300, top speed to 90 mph, and injury percent to zero? Skill level is preserved. Choose Apply afterwards.', 'Use preset')) setFields({ level: 99, levelCap: 99, limitMaxLevel: 99, stamina: 300, jump: 300, speed: 90, injuryPercent: 0 }); return;
    case 'apply-weapon': return apply({ weaponEdits: [weaponPayload(weaponChoices(g).find(x => x.id === selected.weapon).record, f)] });
    case 'max-weapon': {
      const w = weaponChoices(g).find(x => x.id === selected.weapon)?.record;
      if (!w) throw new Error('Select a weapon first.');
      const payload = maxWeaponPayload(w, f);
      if (await confirm('Apply maximum weapon stats?', 'This replaces the numeric fields with Attack 99,999; level and cap 9,999; bonuses 9,999; and resistances 100%, then applies them immediately. Your currently selected abilities are kept. Very high displayed Attack can produce 0–1 actual damage in game.', 'Apply max stats')) return apply({ weaponEdits: [payload] });
      return;
    }
    case 'apply-ability': return apply({ characterAbilityEdits: [abilityPayload(array(g.abilitiesSigils?.characterAbilities).find(x => String(x.recordIndex) === selected.ability), f.abilityLevel, f.abilityEnabled)] });
    case 'own-sigil': case 'remove-sigil': {
      const row = array(g.abilitiesSigils?.sigils).find(x => String(x.bank) === selected.sigil);
      if (!row) throw new Error('Select a Sigil first.');
      const owned = name === 'own-sigil';
      const payload = sigilPayload(row, owned);
      if (!owned && !(await confirm('Remove Sigil ownership?', `Mark ${row.name} as not owned in the working copy?`, 'Set not owned'))) return;
      return apply({ sigilEdits: [payload] });
    }
    case 'apply-item': {
      const group = currentGroup(), row = array(group?.entries).find(x => String(x.fixId) === selected[`${page}Item`]);
      if (page === 'inventory') {
        const payload = inventoryPayload(group, row, f.itemOwned, f.itemQuantity);
        if (!payload.owned && !(await confirm('Remove item ownership?', `Mark ${row.name} as not owned and set its quantity to zero?`, 'Set not owned'))) return;
        return apply({ inventoryEdits: [payload] });
      }
      return apply({ collectionEdits: [collectionPayload(group, row, f.itemQuantity)] });
    }
    case 'max-inventory': case 'all-collections': {
      const group = currentGroup();
      if (!group) return;
      if (!array(group.entries).length) throw new Error('There are no supported items in this group.');
      const inv = name === 'max-inventory', quantity = Math.max(1, Math.min(99, Number(group.recommendedQuantity || (inv ? 99 : 1))));
      if (!(await confirm(inv ? 'Max every item in this group?' : 'Add every item in this group?', `Apply quantity ${quantity} to all ${array(group.entries).length} entries in ${fmtKind(group.kind)}? This includes entries hidden by your search.`, inv ? 'Apply max group' : 'Apply add all'))) return;
      const edits = array(group.entries).map(row => inv ? inventoryPayload(group, row, true, quantity) : collectionPayload(group, row, quantity));
      return apply({ [inv ? 'inventoryEdits' : 'collectionEdits']: edits });
    }
    case 'load-catalog': {
      const rows = await call('catalog', {}, 'Loading the reference catalog…');
      if (rows) { catalogRows = array(rows); render(); }
      return;
    }
  }
}
function safe(handler) { return event => Promise.resolve().then(() => handler(event)).catch(error => report(error.message || String(error))); }

$('#navigation').innerHTML = Object.keys(icons).map(id => `<button type="button" data-page="${id}">${svg(id)}<span>${pages[id][0]}</span>${id === 'dashboard' ? '<i class="nav-indicator"></i>' : ''}</button>`).join('');
$('#navigation').addEventListener('click', safe(event => { const id = event.target.closest('[data-page]')?.dataset.page; if (id) return changePage(id); }));
$('#about-button').addEventListener('click', safe(() => changePage('about')));
$('#open-button').addEventListener('click', safe(openGameplay));
$('#avatar-button').addEventListener('click', safe(loadAvatar));
$('#export-button').addEventListener('click', safe(exportFiles));
$('#content').addEventListener('click', safe(async event => {
  const target = event.target.closest('button');
  if (target?.disabled || busy || confirmationPending) return;
  if (target?.dataset.action) return action(target.dataset.action);
  if (target?.dataset.tab) {
    if (target.dataset.tab === (selected.abilityTab || 'character')) return;
    if (!(await discardInputs())) return;
    selected.abilityTab = target.dataset.tab; render(); return;
  }
  const row = event.target.closest('[data-record]');
  if (row) {
    const key = page === 'abilities' ? (selected.abilityTab === 'sigils' ? 'sigil' : 'ability') : `${page}Item`;
    if (selected[key] === row.dataset.record) return;
    if (!(await discardInputs())) return;
    selected[key] = row.dataset.record; render();
  }
}));
$('#content').addEventListener('change', safe(async event => {
  const el = event.target;
  if (busy || confirmationPending) return;
  if (el.matches('.edit-input')) { if (el.name === 'itemOwned') syncInventoryQuantity(); observeEdits(); return; }
  if (el.dataset.choice) {
    const key = el.dataset.choice, value = el.value;
    if (selected[key] === value) return;
    if (!(await discardInputs())) { el.value = selected[key] || ''; return; }
    selected[key] = value;
    if (key.endsWith('Group')) { delete selected[`${page}Item`]; selected[`${page}Query`] = ''; }
    render();
  }
}));
$('#content').addEventListener('input', safe(async event => {
  const el = event.target;
  if (busy || confirmationPending) return;
  if (el.matches('.edit-input')) { if (el.name === 'itemOwned') syncInventoryQuantity(); observeEdits(); return; }
  if (!['item-search', 'database-search'].includes(el.id)) return;
  // Searching never discards typed edit fields; filter rows in place.
  const text = el.value;
  if (el.id === 'database-search') selected.databaseQuery = text;
  else selected[`${page}Query`] = text;
  const scroll = $('#content .table-scroll');
  if (el.id === 'database-search') {
    const matched = filterRows(catalogRows, text);
    scroll.outerHTML = table(['Name', 'Kind', 'Category', 'FixID', 'Bank'], matched.slice(0, 1000).map(x => ({ record: x, cells: [x.name, x.kind, x.category, x.fixIdHex, x.bank] })), x => x.fixId, null, false);
    $('#content .result-count').textContent = `${number(matched.length)} matches${matched.length > 1000 ? ' · first 1,000 shown' : ''}`;
  } else {
    const matched = filterRows(currentGroup()?.entries, text);
    scroll.outerHTML = table(['Item', 'Quantity', 'Owned', 'FixID'], matched.map(x => ({ record: x, cells: [x.name, x.quantity, x.owned ? 'Yes' : 'No', x.fixIdHex] })), x => x.fixId, selected[`${page}Item`]);
    $('#content .result-count').textContent = `${number(matched.length)} items`;
    const hidden = $('#hidden-selection');
    if (hidden) hidden.hidden = !selected[`${page}Item`] || matched.some(x => String(x.fixId) === selected[`${page}Item`]);
  }
}));
document.addEventListener('keydown', safe(event => {
  if (busy || confirmationPending || !(event.ctrlKey || event.metaKey)) return;
  if (event.key.toLowerCase() === 'o') { event.preventDefault(); if (event.shiftKey ? state.gameplay : state.backendReady) return event.shiftKey ? loadAvatar() : openGameplay(); }
  if (event.key.toLowerCase() === 's') { event.preventDefault(); if (state.canExport || array(state.dirty).length) return exportFiles(); }
}));

render();
if (native()) {
  const initial = await call('status', {}, 'Checking save engine…');
  if (initial) {
    adopt(initial);
    if (!initial.backendReady) report(initial.backendError || 'The bundled save engine could not be started. Re-extract the complete application package.');
  }
} else {
  state.backendError = 'Desktop application required';
  report('Interface preview only. Open the built desktop application to load or edit saves; no save engine is connected here.', 'info');
  chrome();
}
