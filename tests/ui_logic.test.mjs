import test from 'node:test';
import assert from 'node:assert/strict';
import { integer, decimal, activeWeapons, weaponChoices, weaponValues, weaponPayload, maxWeaponPayload,
  weaponAbilityChoices, characterPayload, chocoboPayload, chocoboName, abilityPayload, inventoryPayload,
  collectionPayload, sigilPayload, filterRows, dirtyMessage } from '../ui/logic.mjs';

function weapon(overrides = {}) {
  return { bank: 7, name: 'Parrying Daggers', initialized: true, owned: true, availableToActiveGlaive: true,
    equippedByActiveGlaive: false, equipmentSlot: -1, equipmentOwner: -1, rank: 3, attack: 70,
    vitality: 15, critical: 10, recoverMp: 20, slotCount: 2, remodelFails: 25,
    ability1: 0x0105e7ca, ability2: 0x0105ce8f, residentAbility: 891, residentAbilityBank: 31,
    statusAdjust: [10, 20, 30, 40, 50, 135, 60, 246, 357, 468, 579, -30, 25, -10, 8, -7, 680, 50, 791], ...overrides };
}
test('strict inputs reject missing, fractional, infinite and out-of-range values', () => {
  for (const value of ['', ' ', null, '1.5', 'NaN', 'Infinity', '12px']) assert.throws(() => integer(value, 'Level', 1, 99));
  assert.equal(integer('2,147,483,647', 'kW', 0, 2147483647), 2147483647);
  assert.throws(() => integer(2147483648, 'kW', 0, 2147483647));
  assert.throws(() => decimal('', 'Speed', 0, 999.9));
  assert.throws(() => decimal('NaN', 'Speed', 0, 999.9));
});
test('weapon view and apply preserve unknown slots and reverse both ability slots exactly once', () => {
  const w = weapon(), view = weaponValues(w), payload = weaponPayload(w, view);
  assert.equal(view.visibleAbility1, w.ability2);
  assert.equal(view.visibleAbility2, w.ability1);
  assert.equal(view.fire, -25);
  assert.equal(view.shot, 30);
  assert.deepEqual(payload.statusAdjust, w.statusAdjust);
  for (const key of ['rank', 'bank', 'owned', 'ability1', 'ability2', 'residentAbility', 'residentAbilityBank']) assert.equal(payload[key], w[key]);
  assert.equal(payload.remodelFails, w.remodelFails);
  assert.equal(w.statusAdjust[5], 135);
});
test('manual resistance signs survive unrelated attack changes', () => {
  const w = weapon(), fields = { ...weaponValues(w), attack: '400' };
  const result = weaponPayload(w, fields);
  assert.equal(result.attack, 400);
  assert.deepEqual(result.statusAdjust.slice(11, 16), [-30, 25, -10, 8, -7]);
});
test('unknown current weapon abilities remain selectable and unchanged', () => {
  const w = weapon({ ability1: 0xf1234567, ability2: 0xe9876543 });
  assert.equal(weaponAbilityChoices(w).length, 5);
  const result = weaponPayload(w, weaponValues(w));
  assert.equal(result.ability1, 0xf1234567);
  assert.equal(result.ability2, 0xe9876543);
  assert.throws(() => weaponPayload(w, { ...weaponValues(w), visibleAbility1: 1243 }));
  assert.throws(() => weaponPayload(w, { ...weaponValues(w), visibleAbility1: w.ability1 }));
  assert.deepEqual(weaponAbilityChoices(w, 1).filter(x => x.name.startsWith('Current')).map(x => x.id), [w.ability2]);
});
test('max weapon changes mapped stats while preserving identity, abilities and opaque slots', () => {
  const w = weapon(), result = maxWeaponPayload(w);
  assert.equal(result.attack, 99999);
  assert.equal(result.remodelFails, 9999);
  for (const i of [5, 7, 8, 9, 10, 16, 18]) assert.equal(result.statusAdjust[i], w.statusAdjust[i]);
  for (const i of [11, 12, 13, 14, 15]) assert.equal(result.statusAdjust[i], -100);
  assert.equal(result.ability1, w.ability1);
  assert.equal(result.ability2, w.ability2);
  assert.equal(result.rank, w.rank);
  assert.equal(result.slotCount, 2);
});
test('legacy hidden weapon fields are normalized without touching stat bonuses', () => {
  const w = weapon({ vitality: 9999, critical: -50, recoverMp: 50000, slotCount: 255 });
  const result = weaponPayload(w, weaponValues(w));
  assert.equal(result.vitality, 50);
  assert.equal(result.critical, 0);
  assert.equal(result.recoverMp, 9999);
  assert.equal(result.slotCount, 2);
  assert.equal(result.statusAdjust[1], w.statusAdjust[1]);
});
test('only initialized owned active-Glaive weapons are offered and duplicate names retain identity', () => {
  const g = { weapons: [weapon(), weapon({ bank: 12 }), weapon({ bank: 19, owned: false }), weapon({ bank: 20, initialized: false }), weapon({ bank: 21, availableToActiveGlaive: false }), weapon({ bank: 30, equippedByActiveGlaive: true, equipmentSlot: 1 })] };
  assert.equal(activeWeapons(g).length, 3);
  const choices = weaponChoices(g);
  assert.equal(choices[0].id, '30');
  assert.notEqual(choices[1].label, choices[2].label);
  assert.deepEqual(choices.slice(1).map(x => x.id), ['7', '12']);
});
test('character payload targets persistent fields and enforces HP/MP and level limits', () => {
  const fields = { hp: 100, hpMax: 200, mp: 10, mpMax: 20, level: 40, strength: 10, vitality: 20, magic: 30, spirit: 40, critical: 50 };
  assert.deepEqual(characterPayload(fields, { levelMax: 60 }), fields);
  assert.throws(() => characterPayload({ ...fields, hp: 201 }, { levelMax: 60 }));
  assert.throws(() => characterPayload({ ...fields, mp: 21 }, { levelMax: 60 }));
  assert.throws(() => characterPayload({ ...fields, level: 61 }, { levelMax: 60 }));
});
test('Chocobo identity, float precision and hierarchy are preserved', () => {
  const fields = { level: 46, levelCap: 50, limitMaxLevel: 70, skillLevel: 1, stamina: 82, jump: 202, speed: 40.531433, injuryPercent: 0 };
  assert.deepEqual(chocoboPayload({ index: 3 }, fields), { index: 3, ...fields });
  assert.throws(() => chocoboPayload({ index: 3 }, { ...fields, level: 51 }));
  assert.throws(() => chocoboPayload({ index: 3 }, { ...fields, limitMaxLevel: 49 }));
  assert.equal(chocoboName({ nameId: 0x0b01d0c1 }), 'Black Chocobo');
  assert.equal(chocoboName({ nameId: 1, name: 'Unmapped record' }), 'Unmapped record');
});
test('inventory ownership removal writes quantity zero and exact item/group identity', () => {
  const group = { kind: 'materials' }, row = { fixId: 0xf0000011 };
  assert.deepEqual(inventoryPayload(group, row, false, ''), { kind: 'materials', fixId: 0xf0000011, owned: false, quantity: 0 });
  assert.throws(() => inventoryPayload(group, row, true, ''));
  assert.deepEqual(collectionPayload(group, row, '99'), { kind: 'materials', fixId: 0xf0000011, quantity: 99 });
});
test('character ability updates preserve all identity fields', () => {
  const row = { recordIndex: 3, fixId: 0x01001000, abilityId: 9823, weaponBank: -1 };
  assert.deepEqual(abilityPayload(row, '20', false), { ...row, enabled: false, level: 20 });
  assert.throws(() => abilityPayload(null, 20, true));
});
test('Sigil ownership preserves exact bank identity and rejects a missing identity', () => {
  assert.deepEqual(sigilPayload({ bank: 0, writable: true }, true), { bank: 0, owned: true });
  assert.deepEqual(sigilPayload({ bank: 4, writable: false }, false), { bank: 4, owned: false });
  for (const bank of [null, undefined, '', '0', -1]) assert.throws(() => sigilPayload({ bank, writable: true }, true));
  assert.throws(() => sigilPayload({ bank: 4, writable: false }, true));
});
test('nullable arrays are handled and filters match catalog categories without mutation', () => {
  assert.deepEqual(activeWeapons({ weapons: null }), []);
  assert.deepEqual(filterRows(null, 'anything'), []);
  const rows = [{ name: 'Iron', category: 'Materials', fixIdHex: '0x123' }];
  assert.deepEqual(filterRows(rows, 'MATERIALS'), rows);
  assert.deepEqual(filterRows(rows, '0x123'), rows);
  assert.match(dirtyMessage(true, ['gameplay0']), /not been applied/);
  assert.match(dirtyMessage(true, ['gameplay0']), /not been exported/);
});

test('save record identity and protected weapon slots must be present rather than defaulting to zero', () => {
  const w = weapon();
  assert.throws(() => weaponPayload({ ...w, bank: null }, weaponValues(w)), /identity|bank|record/i);
  assert.throws(() => maxWeaponPayload({ ...w, statusAdjust: w.statusAdjust.slice(0, 18) }), /status|incomplete/i);
  const choco = { level: 1, levelCap: 2, limitMaxLevel: 3, skillLevel: 0, stamina: 1, jump: 1, speed: 1, injuryPercent: 0 };
  assert.throws(() => chocoboPayload({ index: null }, choco), /identity|index|record/i);
  assert.throws(() => inventoryPayload({ kind: 'materials' }, { fixId: null }, true, 1), /identity|fixId|record/i);
});
