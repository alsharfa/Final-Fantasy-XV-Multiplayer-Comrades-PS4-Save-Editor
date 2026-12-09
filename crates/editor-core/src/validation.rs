//! Validate the desktop command surface before invoking the serializer.
//! Binary-layout and protected-byte checks remain in ForgeCore.
use serde_json::{Map, Value};
use std::collections::HashSet;

type Object = Map<String, Value>;

fn object<'a>(value: &'a Value, name: &str) -> Result<&'a Object, String> {
    value
        .as_object()
        .ok_or_else(|| format!("{name} must be an object."))
}

fn fields(value: &Object, names: &[&str], required: bool) -> Result<(), String> {
    for name in value.keys() {
        if !names.contains(&name.as_str()) {
            return Err(format!("Unsupported edit field: {name}."));
        }
    }
    if required {
        for name in names {
            if !value.contains_key(*name) {
                return Err(format!("Missing edit field: {name}."));
            }
        }
    }
    Ok(())
}

fn integer(value: &Object, key: &str, min: i64, max: i64) -> Result<i64, String> {
    let n = value
        .get(key)
        .and_then(Value::as_i64)
        .ok_or_else(|| format!("{key} must be a whole number."))?;
    if !(min..=max).contains(&n) {
        return Err(format!("{key} must be between {min} and {max}."));
    }
    Ok(n)
}

fn boolean(value: &Object, key: &str) -> Result<bool, String> {
    value
        .get(key)
        .and_then(Value::as_bool)
        .ok_or_else(|| format!("{key} must be true or false."))
}

fn text<'a>(value: &'a Object, key: &str) -> Result<&'a str, String> {
    value
        .get(key)
        .and_then(Value::as_str)
        .ok_or_else(|| format!("{key} must be text."))
}

fn records<'a>(summary: &'a Value, key: &str) -> &'a [Value] {
    summary
        .get(key)
        .and_then(Value::as_array)
        .map(Vec::as_slice)
        .unwrap_or(&[])
}

fn selected<'a>(rows: &'a [Value], key: &str, n: i64) -> Result<&'a Value, String> {
    rows.iter()
        .find(|row| row.get(key).and_then(Value::as_i64) == Some(n))
        .ok_or_else(|| {
            "The selected record is no longer present in this save. Reload its current values."
                .into()
        })
}

fn unchanged(edit: &Object, current: &Value, key: &str) -> Result<(), String> {
    if edit.get(key) != current.get(key) {
        return Err(format!(
            "The protected {key} field must match the selected record."
        ));
    }
    Ok(())
}

pub(crate) fn validate_avatar(request: &Value, summary: &Value) -> Result<(), String> {
    let edit = object(request, "Character edit")?;
    fields(
        edit,
        &[
            "hp", "hpMax", "mp", "mpMax", "level", "strength", "vitality", "magic", "spirit",
            "critical",
        ],
        true,
    )?;
    let hp = integer(edit, "hp", 0, 9_999_999)?;
    let hp_max = integer(edit, "hpMax", 1, 9_999_999)?;
    let mp = integer(edit, "mp", 0, 9_999_999)?;
    let mp_max = integer(edit, "mpMax", 1, 9_999_999)?;
    integer(
        edit,
        "level",
        1,
        summary
            .get("levelMax")
            .and_then(Value::as_i64)
            .unwrap_or(99)
            .max(1),
    )?;
    for key in ["strength", "vitality", "magic", "spirit", "critical"] {
        integer(edit, key, 0, 999_999)?;
    }
    if hp > hp_max || mp > mp_max {
        return Err("Current HP/MP cannot be greater than their maximums.".into());
    }
    Ok(())
}

pub(crate) fn validate_gameplay(request: &Value, summary: &Value) -> Result<(), String> {
    let edit = object(request, "Edit request")?;
    fields(
        edit,
        &[
            "gil",
            "kw",
            "weaponEdits",
            "chocoboEdits",
            "collectionEdits",
            "inventoryEdits",
            "sigilEdits",
            "characterAbilityEdits",
        ],
        false,
    )?;
    if edit.is_empty() {
        return Err("Change a value before pressing Apply.".into());
    }
    if edit.contains_key("gil") {
        integer(edit, "gil", 0, 999_999_999)?;
    }
    if edit.contains_key("kw") {
        integer(edit, "kw", 0, 2_147_483_647)?;
    }
    let mut identities = HashSet::new();
    for key in [
        "weaponEdits",
        "chocoboEdits",
        "collectionEdits",
        "inventoryEdits",
        "sigilEdits",
        "characterAbilityEdits",
    ] {
        if let Some(value) = edit.get(key) {
            let rows = value
                .as_array()
                .ok_or_else(|| format!("{key} must be a list."))?;
            if rows.is_empty() || rows.len() > 20_000 {
                return Err(format!("{key} must contain between 1 and 20,000 records."));
            }
            for row in rows {
                let row = object(row, key)?;
                let identity = match key {
                    "weaponEdits" => validate_weapon(row, summary)?,
                    "chocoboEdits" => validate_chocobo(row, summary)?,
                    "collectionEdits" => validate_item(row, summary, false)?,
                    "inventoryEdits" => validate_item(row, summary, true)?,
                    "sigilEdits" => validate_sigil(row, summary)?,
                    "characterAbilityEdits" => validate_ability(row, summary)?,
                    _ => unreachable!(),
                };
                if !identities.insert(identity) {
                    return Err("The same record appears more than once in this request.".into());
                }
            }
        }
    }
    Ok(())
}

fn validate_weapon(edit: &Object, summary: &Value) -> Result<String, String> {
    fields(
        edit,
        &[
            "bank",
            "owned",
            "rank",
            "attack",
            "vitality",
            "critical",
            "recoverMp",
            "slotCount",
            "remodelFails",
            "ability1",
            "ability2",
            "residentAbility",
            "residentAbilityBank",
            "statusAdjust",
        ],
        true,
    )?;
    let bank = integer(edit, "bank", 0, i32::MAX as i64)?;
    let current = selected(records(summary, "weapons"), "bank", bank)?;
    for key in ["initialized", "owned", "availableToActiveGlaive"] {
        if current.get(key).and_then(Value::as_bool) != Some(true) {
            return Err(
                "Only an initialized weapon owned by the active Glaive can be edited.".into(),
            );
        }
    }
    boolean(edit, "owned")?;
    unchanged(edit, current, "owned")?;
    unchanged(edit, current, "rank")?;
    let rank = integer(edit, "rank", 0, i32::MAX as i64)?;
    if rank > 99 && current.get("rank").and_then(Value::as_i64) != Some(rank) {
        return Err("Existing internal weapon ranks above 99 must be preserved.".into());
    }
    integer(edit, "attack", 0, 99_999)?;
    integer(edit, "vitality", 0, 50)?;
    integer(edit, "critical", 0, 100)?;
    integer(edit, "recoverMp", 0, 9_999)?;
    integer(edit, "slotCount", 0, 2)?;
    let level = integer(edit, "remodelFails", 1, 9_999)?;
    for key in ["residentAbility", "residentAbilityBank"] {
        unchanged(edit, current, key)?;
    }
    for key in ["ability1", "ability2"] {
        let id = integer(edit, key, 0, u32::MAX as i64)?;
        if ![0x0105_E7CA, 0x0105_CE8F, 0x0100_9E27].contains(&id)
            && current.get(key).and_then(Value::as_i64) != Some(id)
        {
            return Err(
                "Choose a verified weapon ability, or preserve the current unmapped ability."
                    .into(),
            );
        }
    }
    let values = edit
        .get("statusAdjust")
        .and_then(Value::as_array)
        .ok_or("Weapon statusAdjust must contain 19 integers.")?;
    let old = current
        .get("statusAdjust")
        .and_then(Value::as_array)
        .ok_or("The selected weapon is missing its status fields.")?;
    if values.len() != 19 || old.len() != 19 {
        return Err("Weapon statusAdjust must contain exactly 19 integers.".into());
    }
    for (index, value) in values.iter().enumerate() {
        let n = value
            .as_i64()
            .ok_or("Weapon status fields must be integers.")?;
        let valid = match index {
            0 | 1 | 2 | 3 | 4 | 6 => (-9_999..=9_999).contains(&n),
            11..=15 => (-100..=100).contains(&n),
            17 => (1..=9_999).contains(&n) && level <= n,
            _ => value == &old[index],
        };
        if !valid {
            return Err(format!(
                "Weapon status field {index} is out of range or changes a protected value."
            ));
        }
    }
    Ok(format!("weapon:{bank}"))
}

fn validate_chocobo(edit: &Object, summary: &Value) -> Result<String, String> {
    fields(
        edit,
        &[
            "index",
            "level",
            "levelCap",
            "limitMaxLevel",
            "skillLevel",
            "stamina",
            "jump",
            "speed",
            "injuryPercent",
        ],
        true,
    )?;
    let index = integer(edit, "index", 0, i32::MAX as i64)?;
    selected(records(summary, "chocobos"), "index", index)?;
    let level = integer(edit, "level", 1, 999)?;
    let cap = integer(edit, "levelCap", 1, 999)?;
    let limit = integer(edit, "limitMaxLevel", 1, 999)?;
    if level > cap || cap > limit {
        return Err("Chocobo level must be at most its cap, and the cap at most its limit.".into());
    }
    integer(edit, "skillLevel", 0, 999)?;
    integer(edit, "stamina", 0, 9_999)?;
    integer(edit, "jump", 0, 9_999)?;
    integer(edit, "injuryPercent", 0, 100)?;
    let speed = edit
        .get("speed")
        .and_then(Value::as_f64)
        .ok_or("Chocobo speed must be a number.")?;
    if !speed.is_finite() || !(0.0..=999.9).contains(&speed) {
        return Err("Chocobo speed must be between 0 and 999.9.".into());
    }
    Ok(format!("chocobo:{index}"))
}

fn validate_item(edit: &Object, summary: &Value, inventory: bool) -> Result<String, String> {
    fields(
        edit,
        if inventory {
            &["kind", "fixId", "owned", "quantity"]
        } else {
            &["kind", "fixId", "quantity"]
        },
        true,
    )?;
    let kind = text(edit, "kind")?;
    let id = integer(edit, "fixId", 0, u32::MAX as i64)?;
    let groups = records(
        summary,
        if inventory {
            "inventoryGroups"
        } else {
            "collections"
        },
    );
    let group = groups
        .iter()
        .find(|group| group.get("kind").and_then(Value::as_str) == Some(kind))
        .ok_or("The selected item group is not available in this save.")?;
    selected(records(group, "entries"), "fixId", id)?;
    let owned = if inventory {
        boolean(edit, "owned")?
    } else {
        true
    };
    integer(
        edit,
        "quantity",
        if owned { 1 } else { 0 },
        if owned { 99 } else { 0 },
    )?;
    // The engine applies shared item IDs canonically across collection/inventory views.
    Ok(format!("item:{id}"))
}

fn validate_sigil(edit: &Object, summary: &Value) -> Result<String, String> {
    fields(edit, &["bank", "owned"], true)?;
    let bank = integer(edit, "bank", 0, i32::MAX as i64)?;
    let abilities = summary.get("abilitiesSigils").unwrap_or(&Value::Null);
    let current = selected(records(abilities, "sigils"), "bank", bank)?;
    if boolean(edit, "owned")? && current.get("writable").and_then(Value::as_bool) != Some(true) {
        return Err("This Sigil is not initialized for ownership editing.".into());
    }
    Ok(format!("sigil:{bank}"))
}

fn validate_ability(edit: &Object, summary: &Value) -> Result<String, String> {
    fields(
        edit,
        &[
            "recordIndex",
            "fixId",
            "abilityId",
            "weaponBank",
            "enabled",
            "level",
        ],
        true,
    )?;
    let index = integer(edit, "recordIndex", 0, i32::MAX as i64)?;
    let abilities = summary.get("abilitiesSigils").unwrap_or(&Value::Null);
    let current = selected(
        records(abilities, "characterAbilities"),
        "recordIndex",
        index,
    )?;
    for key in ["fixId", "abilityId", "weaponBank"] {
        unchanged(edit, current, key)?;
    }
    boolean(edit, "enabled")?;
    integer(edit, "level", 0, 99)?;
    Ok(format!("ability:{index}"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn refuses_derived_character_and_unknown_fields() {
        assert!(validate_gameplay(&json!({"character":{"hp":999}}), &json!({})).is_err());
        assert!(validate_gameplay(&json!({"gil":1,"unexpected":0}), &json!({})).is_err());
        assert!(validate_gameplay(&json!({"gil":1,"kw":2_147_483_647_i64}), &json!({})).is_ok());
        assert!(validate_gameplay(&json!({"kw":2_147_483_648_i64}), &json!({})).is_err());
    }

    #[test]
    fn refuses_missing_character_fields_and_invalid_hp() {
        let summary = json!({"levelMax":99});
        assert!(validate_avatar(&json!({"hp":10}), &summary).is_err());
        let mut edit = json!({"hp":10,"hpMax":10,"mp":5,"mpMax":5,"level":99,"strength":1,"vitality":1,"magic":1,"spirit":1,"critical":1});
        assert!(validate_avatar(&edit, &summary).is_ok());
        edit["hp"] = json!(11);
        assert!(validate_avatar(&edit, &summary).is_err());
    }

    #[test]
    fn rejects_cross_view_duplicate_item_and_forged_identity() {
        let summary = json!({"collections":[{"kind":"Treasure","entries":[{"fixId":1}]}],"inventoryGroups":[{"kind":"Treasure","entries":[{"fixId":1}]}]});
        let request = json!({"collectionEdits":[{"kind":"Treasure","fixId":1,"quantity":2}],"inventoryEdits":[{"kind":"Treasure","fixId":1,"owned":true,"quantity":3}]});
        assert!(validate_gameplay(&request, &summary).is_err());
        assert!(validate_gameplay(
            &json!({"inventoryEdits":[{"kind":"Treasure","fixId":2,"owned":true,"quantity":3}]}),
            &summary
        )
        .is_err());
    }

    #[test]
    fn weapon_edits_cannot_change_the_preserved_ownership_state() {
        let mut status = vec![json!(0); 19];
        status[17] = json!(99);
        let weapon = json!({
            "bank": 1, "initialized": true, "owned": true,
            "availableToActiveGlaive": true, "rank": 7, "attack": 50,
            "vitality": 0, "critical": 0, "recoverMp": 0, "slotCount": 2,
            "remodelFails": 10, "ability1": 0x0100_9E27,
            "ability2": 0x0100_9E27, "residentAbility": 0,
            "residentAbilityBank": -1, "statusAdjust": status
        });
        let summary = json!({"weapons": [weapon.clone()]});
        let mut edit = weapon.as_object().unwrap().clone();
        for key in ["initialized", "availableToActiveGlaive"] {
            edit.remove(key);
        }
        assert!(validate_gameplay(&json!({"weaponEdits": [edit.clone()]}), &summary).is_ok());
        edit.insert("owned".into(), json!(false));
        assert!(validate_gameplay(&json!({"weaponEdits": [edit]}), &summary).is_err());
    }
}
