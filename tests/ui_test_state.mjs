// Deliberately synthetic, TEST-ONLY interface state. Never used by the application.
export function richTestState() {
  const weapon = { bank: 7, name: 'Test Parrying Daggers', initialized: true, owned: true, availableToActiveGlaive: true,
    equippedByActiveGlaive: true, equipmentSlot: 1, equipmentOwner: 0, rank: 3, attack: 70,
    vitality: 15, critical: 10, recoverMp: 20, slotCount: 2, remodelFails: 25, fixId: 0x01000001, fixIdHex: '0x01000001',
    ability1: 0x0105e7ca, ability2: 0x0105ce8f, residentAbility: 891, residentAbilityBank: 31,
    statusAdjust: [10, 20, 30, 40, 50, 135, 60, 246, 357, 468, 579, -30, 25, -10, 8, -7, 680, 50, 791] };
  return { backendReady: true, backendVersion: '2.8.0-wpf', backendError: null, dirty: [], canExport: false, lastVerification: null, notice: null,
    gameplay: { avatarName: 'Synthetic test Glaive', saveIndex: 0, gil: 12345, kw: 600,
      character: { level: 40, levelMax: 99, hp: 1200, hpMax: 1200, mp: 200, mpMax: 200, strength: 250, vitality: 180, magic: 140, spirit: 120, critical: 10 },
      health: { status: 'PASS', confidence: 'Synthetic fixture', summary: 'Test-only validation data.', checks: [{ name: 'Structure', status: 'PASS', detail: 'Synthetic test record' }] },
      weapons: [weapon, { ...weapon, bank: 9, name: 'Test spare weapon', equippedByActiveGlaive: false, equipmentOwner: -1, equipmentSlot: -1 }],
      chocobos: [{ index: 0, nameId: 0x0b01d0c1, nameIdHex: '0x0B01D0C1', name: 'Chocobo', rarity: 2, color: 0, level: 46, levelCap: 50, limitMaxLevel: 70, skillLevel: 1, stamina: 82, jump: 202, speed: 40.531433, injuryPercent: 0, isInjured: false }],
      abilitiesSigils: { characterAbilities: [{ recordIndex: 3, name: 'Test ability', fixId: 0x1000200, fixIdHex: '0x01000200', level: 2, enabled: true, abilityId: 50, weaponBank: -1 }],
        sigils: [{ bank: 4, name: 'Test writable Sigil', owned: false, writable: true, initialized: true, fixIdHex: '0x12345678' }, { bank: 5, name: 'Test protected Sigil', owned: false, writable: false, initialized: false, fixIdHex: '0x12345679' }],
        abilityTree: { note: 'Synthetic ability tree; read-only.', enabled: [{ fixId: 13, fixIdHex: '0x0000000D', bankNumber: 5 }] } },
      collections: [{ kind: 'treasures', recommendedQuantity: 1, entries: [{ fixId: 15, fixIdHex: '0x0000000F', name: 'Test treasure', owned: false, quantity: 0 }] }],
      inventoryGroups: [{ kind: 'materials', recommendedQuantity: 99, entries: [{ fixId: 11, fixIdHex: '0x0000000B', name: 'Test iron', owned: true, quantity: 12 }, { fixId: 12, fixIdHex: '0x0000000C', name: 'Test crystal', owned: false, quantity: 0 }] }],
    }, avatar: { hp: 1000, hpMax: 1200, mp: 100, mpMax: 200, level: 40, levelMax: 99, strength: 100, vitality: 100, magic: 100, spirit: 100, critical: 10 } };
}
