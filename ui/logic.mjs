// Save-specific transformations ported from the v1.8.3 Python interface.
// The Rust service and existing save engine independently validate requests.
export const VERIFIED_ABILITIES = Object.freeze([
  { id: 0x01009e27, name: 'None' },
  { id: 0x0105e7ca, name: 'Penetrator X' },
  { id: 0x0105ce8f, name: 'Punisher II' },
]);
export const BONUS_INDICES = Object.freeze({ strength: 0, vitalityBonus: 1, magic: 2, spirit: 3, hpBonus: 4, mpBonus: 6 });
export const RESISTANCE_INDICES = Object.freeze({ shot: 11, fire: 12, ice: 13, lightning: 14, dark: 15 });
export const array = (value) => Array.isArray(value) ? value : [];
export const hex = (value) => Number.isSafeInteger(value) && value >= 0 && value <= 0xffffffff ? `0x${value.toString(16).padStart(8, '0').toUpperCase()}` : '—';

function recordInteger(value, label, min = 0, max = 0xffffffff) {
  if (!Number.isSafeInteger(value) || value < min || value > max) throw new Error(`The selected record has an invalid or missing ${label}. Reload the save before editing it.`);
  return value;
}
function boolean(value, label) {
  if (typeof value !== 'boolean') throw new Error(`${label} is missing or invalid.`);
  return value;
}

export function integer(value, label, min, max) {
  const text = String(value ?? '').trim().replaceAll(',', '');
  if (!/^[+-]?\d+$/.test(text)) throw new Error(`${label} must be a whole number.`);
  const n = Number(text);
  if (!Number.isSafeInteger(n) || n < min || n > max) throw new Error(`${label} must be between ${min.toLocaleString()} and ${max.toLocaleString()}.`);
  return n;
}
export function decimal(value, label, min, max) {
  const text = String(value ?? '').trim().replaceAll(',', '');
  if (!text) throw new Error(`${label} must be a number.`);
  const n = Number(text);
  if (!Number.isFinite(n) || n < min || n > max) throw new Error(`${label} must be between ${min} and ${max}.`);
  return n;
}

export function activeWeapons(summary) {
  return array(summary?.weapons).filter(w => w?.initialized === true && w.owned === true && w.availableToActiveGlaive === true)
    .sort((a, b) => Number(!a.equippedByActiveGlaive) - Number(!b.equippedByActiveGlaive)
      || Number(a.equipmentSlot ?? 999) - Number(b.equipmentSlot ?? 999)
      || String(a.name ?? '').toLowerCase().localeCompare(String(b.name ?? '').toLowerCase())
      || Number(a.bank) - Number(b.bank));
}
export function weaponChoices(summary) {
  const rows = activeWeapons(summary);
  const base = w => `${w.name || 'Weapon'} · ${w.equippedByActiveGlaive ? `Equipped slot ${w.equipmentSlot}` : 'Owned inventory'}`;
  const totals = new Map(), seen = new Map();
  rows.forEach(w => totals.set(base(w), (totals.get(base(w)) || 0) + 1));
  return rows.map(w => {
    const text = base(w), copy = (seen.get(text) || 0) + 1;
    seen.set(text, copy);
    return { id: String(w.bank), label: `${text}${totals.get(text) > 1 ? ` · Copy ${copy}` : ''}`, record: w };
  });
}
export function weaponAbilityChoices(w, visibleSlot = null) {
  const choices = VERIFIED_ABILITIES.map(x => ({ ...x }));
  const slots = visibleSlot == null ? [1, 2] : [3 - Number(visibleSlot)];
  for (const slot of slots) {
    const id = recordInteger(w?.[`ability${slot}`], `weapon ability ${slot}`);
    if (!choices.some(x => x.id === id)) {
      const fallback = String(w[`ability${slot}Name`] || '').trim();
      const name = fallback && !['unknown', 'none'].includes(fallback.toLowerCase()) ? `${fallback} · ` : '';
      choices.push({ id, name: `Current / unmapped: ${name}${hex(id)}` });
    }
  }
  return choices;
}
function statusArray(w) {
  if (!Array.isArray(w?.statusAdjust) || w.statusAdjust.length !== 19) throw new Error('This weapon has incomplete status data. Reload the save; missing protected values cannot be guessed.');
  return w.statusAdjust.map((value, index) => recordInteger(value, `weapon status field ${index}`, -2147483648, 2147483647));
}
export function weaponValues(w) {
  preservedWeapon(w);
  const st = statusArray(w);
  const values = { level: w.remodelFails ?? 0, levelCap: st[17], attack: w.attack ?? 0,
    visibleAbility1: w.ability2 ?? 0, visibleAbility2: w.ability1 ?? 0 };
  Object.entries(BONUS_INDICES).forEach(([key, idx]) => { values[key] = st[idx]; });
  Object.entries(RESISTANCE_INDICES).forEach(([key, idx]) => { values[key] = -Number(st[idx]); });
  return values;
}
function internalFields(w, maximum = false) {
  const limits = { vitality: 50, critical: 100, recoverMp: 9999, slotCount: 2 };
  return Object.fromEntries(Object.entries(limits).map(([key, max]) => [key, maximum ? max : Math.min(max, Math.max(0, recordInteger(w[key], key, -2147483648, 2147483647)))]));
}
function preservedWeapon(w) {
  return { bank: recordInteger(w?.bank, 'weapon bank', 0, 2147483647), owned: boolean(w.owned, 'Weapon ownership'), rank: recordInteger(w.rank, 'weapon rank', 0, 2147483647),
    ability1: recordInteger(w.ability1, 'weapon ability 1'), ability2: recordInteger(w.ability2, 'weapon ability 2'),
    residentAbility: recordInteger(w.residentAbility, 'resident ability'), residentAbilityBank: recordInteger(w.residentAbilityBank, 'resident ability bank', -2147483648, 2147483647) };
}
function selectedAbilities(w, fields) {
  const visible = [1, 2].map(slot => {
    const id = integer(fields[`visibleAbility${slot}`], `Ability ${slot}`, 0, 0xffffffff);
    if (!weaponAbilityChoices(w, slot).some(x => x.id === id)) throw new Error(`Ability ${slot} is not a verified or current ability for this slot.`);
    return id;
  });
  return { ability1: visible[1], ability2: visible[0] };
}
export function weaponPayload(w, fields) {
  const st = statusArray(w);
  const level = integer(fields.level, 'Current level', 1, 9999);
  const cap = integer(fields.levelCap, 'Level cap', 1, 9999);
  if (level > cap) throw new Error('Current level cannot exceed the level cap.');
  Object.entries(BONUS_INDICES).forEach(([key, idx]) => { st[idx] = integer(fields[key], key, -9999, 9999); });
  Object.entries(RESISTANCE_INDICES).forEach(([key, idx]) => { st[idx] = -integer(fields[key], `${key} resistance`, -100, 100); });
  st[17] = cap;
  return { ...preservedWeapon(w), ...internalFields(w), ...selectedAbilities(w, fields), attack: integer(fields.attack, 'Attack', 0, 99999),
    remodelFails: level, statusAdjust: st };
}
export function maxWeaponPayload(w, fields = null) {
  const st = statusArray(w);
  Object.values(BONUS_INDICES).forEach(idx => { st[idx] = 9999; });
  Object.values(RESISTANCE_INDICES).forEach(idx => { st[idx] = -100; });
  st[17] = 9999;
  return { ...preservedWeapon(w), ...internalFields(w, true), ...(fields ? selectedAbilities(w, fields) : {}), attack: 99999, remodelFails: 9999, statusAdjust: st };
}
export function characterPayload(fields, current) {
  const result = {};
  for (const [key, min, max] of [['hp', 0, 9999999], ['hpMax', 1, 9999999], ['mp', 0, 9999999], ['mpMax', 1, 9999999],
    ['level', 1, Number(current.levelMax ?? 99)], ['strength', 0, 999999], ['vitality', 0, 999999],
    ['magic', 0, 999999], ['spirit', 0, 999999], ['critical', 0, 999999]]) result[key] = integer(fields[key], key, min, max);
  if (result.hp > result.hpMax) throw new Error('HP cannot exceed Max HP.');
  if (result.mp > result.mpMax) throw new Error('MP cannot exceed Max MP.');
  return result;
}
export function maxCharacter(current) {
  return { hp: 99999, hpMax: 99999, mp: 9999, mpMax: 9999, level: current.levelMax ?? 99,
    strength: 9999, vitality: 9999, magic: 9999, spirit: 9999, critical: 9999 };
}
export function chocoboPayload(c, fields) {
  const result = { index: recordInteger(c?.index, 'Chocobo index', 0, 2147483647) };
  for (const [key, min, max] of [['level', 1, 999], ['levelCap', 1, 999], ['limitMaxLevel', 1, 999], ['skillLevel', 0, 999],
    ['stamina', 0, 9999], ['jump', 0, 9999], ['injuryPercent', 0, 100]]) result[key] = integer(fields[key], key, min, max);
  result.speed = decimal(fields.speed, 'Top speed', 0, 999.9);
  if (result.level > result.levelCap) throw new Error('Current level cannot exceed the level cap.');
  if (result.levelCap > result.limitMaxLevel) throw new Error('Level cap cannot exceed the limit max level.');
  return result;
}
export function chocoboName(c) {
  return ({ [0x0b01d0c1]: 'Black Chocobo', [0x0b01d0c3]: 'Blue Chocobo' })[Number(c.nameId)] || c.name || 'Chocobo';
}
export function abilityPayload(row, level, enabled) {
  if (!row) throw new Error('Select an ability first.');
  return { recordIndex: recordInteger(row.recordIndex, 'ability record index', 0, 2147483647), fixId: recordInteger(row.fixId, 'ability FixID'), abilityId: recordInteger(row.abilityId, 'ability ID'),
    weaponBank: recordInteger(row.weaponBank, 'ability weapon bank', -2147483648, 2147483647), enabled: boolean(enabled, 'Ability enabled state'), level: integer(level, 'Ability level', 0, 99) };
}
export function sigilPayload(row, owned) {
  if (!row) throw new Error('Select a Sigil first.');
  const bank = recordInteger(row.bank, 'Sigil bank', 0, 2147483647);
  boolean(owned, 'Sigil ownership');
  if (owned && row.writable !== true) throw new Error('This Sigil is not initialized for ownership editing.');
  return { bank, owned };
}
export function inventoryPayload(group, row, owned, quantity) {
  if (!group || !row) throw new Error('Select an inventory item first.');
  if (typeof group.kind !== 'string' || !group.kind.trim()) throw new Error('The selected item group has no valid identity.');
  return { kind: group.kind, fixId: recordInteger(row.fixId, 'item FixID'), owned: boolean(owned, 'Item ownership'), quantity: owned ? integer(quantity, 'Quantity', 1, 99) : 0 };
}
export function collectionPayload(group, row, quantity) {
  if (!group || !row) throw new Error('Select a collection item first.');
  if (typeof group.kind !== 'string' || !group.kind.trim()) throw new Error('The selected item group has no valid identity.');
  return { kind: group.kind, fixId: recordInteger(row.fixId, 'item FixID'), quantity: integer(quantity, 'Quantity', 1, 99) };
}
export function filterRows(rows, query) {
  const q = String(query ?? '').toLowerCase().trim();
  return array(rows).filter(x => x && typeof x === 'object' && (!q || [x.name, x.fixIdHex, x.kind, x.category].filter(Boolean).join(' ').toLowerCase().includes(q)));
}
export function dirtyMessage(hasInputs, pending = []) {
  return [hasInputs ? 'Your current field changes have not been applied.' : '', array(pending).length ? `Applied changes in ${pending.join(' and ')} have not been exported.` : ''].filter(Boolean).join('\n\n');
}
