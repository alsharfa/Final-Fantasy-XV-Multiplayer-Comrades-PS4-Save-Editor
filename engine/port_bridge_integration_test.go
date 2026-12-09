package main

// These fixtures are deliberately synthetic EBB containers. They exercise the
// real command protocol and cryptographic/file workflow without publishing a
// personal save or claiming that synthetic records are playable game saves.

import (
	"bytes"
	"encoding/binary"
	"encoding/json"
	"math"
	"os"
	"os/exec"
	"path/filepath"
	"testing"
)

func TestMain(m *testing.M) {
	if raw := os.Getenv("FFXV_PORT_CLI_HELPER_ARGS"); raw != "" {
		var args []string
		if err := json.Unmarshal([]byte(raw), &args); err != nil {
			os.Exit(2)
		}
		os.Args = append([]string{"ForgeCore"}, args...)
		main()
		os.Exit(0)
	}
	os.Exit(m.Run())
}

type portEnvelope struct {
	OK      bool            `json:"ok"`
	Error   string          `json:"error"`
	Data    json.RawMessage `json:"data"`
	Version string          `json:"version"`
}

func portCLI(t *testing.T, args ...string) portEnvelope {
	t.Helper()
	var cmd *exec.Cmd
	if exe := os.Getenv("FFXV_PORT_CORE_EXE"); exe != "" {
		cmd = exec.Command(exe, args...)
	} else {
		raw, _ := json.Marshal(args)
		cmd = exec.Command(os.Args[0])
		cmd.Env = append(os.Environ(), "FFXV_PORT_CLI_HELPER_ARGS="+string(raw))
	}
	out, err := cmd.Output()
	if err != nil {
		t.Fatalf("CLI %v failed to start/complete: %v", args, err)
	}
	var result portEnvelope
	if err := json.Unmarshal(out, &result); err != nil {
		t.Fatalf("CLI %v returned invalid JSON: %s (%v)", args, out, err)
	}
	if result.Version != coreVersion {
		t.Fatalf("wrong protocol version: %q", result.Version)
	}
	return result
}

func portDecode(t *testing.T, result portEnvelope, dst any) {
	t.Helper()
	if !result.OK {
		t.Fatalf("core rejected operation: %s", result.Error)
	}
	if err := json.Unmarshal(result.Data, dst); err != nil {
		t.Fatal(err)
	}
}

func portPut32(data []byte, at int, value uint32) {
	binary.LittleEndian.PutUint32(data[at:at+4], value)
}

func portPut16(data []byte, at int, value uint16) {
	binary.LittleEndian.PutUint16(data[at:at+2], value)
}

func portMarker(data []byte, at int, hash uint64) {
	binary.LittleEndian.PutUint64(data[at:at+8], hash)
}

func portSerializeSchema(data []byte, types []SchemaType, revision byte) []byte {
	schemaAt := len(data)
	var schema bytes.Buffer
	put := func(v any) { _ = binary.Write(&schema, binary.LittleEndian, v) }
	str := func(s string) { put(uint32(len(s))); schema.WriteString(s) }
	put(uint32(len(types)))
	for _, st := range types {
		str(st.Name)
		put(st.Hash)
		put(st.ParentHash)
		put(uint16(len(st.Fields)))
		for _, f := range st.Fields {
			str(f.Name)
			str(f.TypeName)
			put(f.Offset)
			put(f.Size)
			schema.Write(f.Tail[:])
		}
	}
	data = append(data, schema.Bytes()...)
	for len(data)%16 != 0 {
		data = append(data, 0)
	}
	footer := make([]byte, footerSize)
	for i := range footer {
		footer[i] = byte(3*i + 7)
	}
	data = append(data, footer...)
	copy(data[:4], []byte{'e', 'b', 'b', revision})
	portPut32(data, 4, 4)
	portPut32(data, 12, uint32(schemaAt))
	return data
}

func portSyntheticGameplay() []byte {
	const commonHash uint64 = 0xA123456712345678
	const chocoboParent uint64 = 0x5E400C02FAA920DB
	const chocoboChild uint64 = 0x11A05E89B8C96B66
	data := make([]byte, 768)
	copy(data[16:], "SYNTHETIC: level/DLC/multi/")
	portMarker(data, 64, partyHash)
	portPut32(data, 64+8+8, 1234)
	portPut32(data, 64+8+33, 17)
	portMarker(data, 256, commonHash)
	portPut32(data, 256+comradesKWOffsetFromMarker, 200)
	portMarker(data, 448, chocoboParent)
	portPut32(data, 456, 1)
	portMarker(data, 464, chocoboChild)
	rb := 472
	portPut32(data, rb, 0x0B01D0C1)
	portPut32(data, rb+4, 2)
	portPut32(data, rb+8, 3)
	portPut32(data, rb+12, 4)
	portPut32(data, rb+0x10, 33)
	portPut32(data, rb+0x14, 30)
	portPut32(data, rb+0x18, math.Float32bits(26.5))
	portPut32(data, rb+0x1c, 3)
	portPut32(data, rb+0x2c, 5)
	portPut32(data, rb+0x3a, 5)
	portPut16(data, rb+0x48, 1)
	portPut16(data, rb+0x4a, 70)
	portPut16(data, rb+0x4c, 50)
	portPut16(data, rb+0x4e, 40)
	portPut16(data, rb+0x50, 10)
	data[rb+0x52] = 2
	portPut32(data, rb+0x53, 5)
	portPut16(data, rb+0x61, 7)
	var inv []SchemaField
	for _, name := range []string{"battle_item", "event_item", "food_item", "treasure_item", "car_item", "leisure_item", "reinforcement_item", "trunk_item"} {
		inv = append(inv, SchemaField{Name: name, TypeName: "Black.Save.Item.SaveItemDataStruct"})
	}
	var eq []SchemaField
	for _, name := range []string{"weapon", "phantom_sword", "accessory", "cloth"} {
		eq = append(eq, SchemaField{Name: name, TypeName: "synthetic-empty-array"})
	}
	types := []SchemaType{
		{Name: "Black.Save.SaveInformation", Hash: 0xA200000000000001},
		{Name: "Black.Save.Party.SavePartyDataStruct", Hash: partyHash},
		{Name: "Black.Save.Item.SaveItemStruct", Hash: itemStructHash, Fields: inv},
		{Name: "Black.Save.Item.SaveItemDataStruct", Hash: itemDataHash, Fields: []SchemaField{{Name: "id", Size: 4}, {Name: "quantity", Offset: 4, Size: 4}}},
		{Name: "Black.Save.Equipment.SaveEquipmentStruct", Hash: equipmentHash, Fields: eq},
		{Name: "Black.Save.Equipment.SaveWeaponStruct", Hash: weaponHash, Fields: []SchemaField{{Name: "payload", Size: 185}}},
		{Name: "Black.Save.Equipment.SaveClothStruct", Hash: clothHash, Fields: []SchemaField{{Name: "payload", Size: 24}}},
		{Name: "Black.Save.Equipment.SaveWeaponEquipmentStruct", Hash: weaponEquipHash},
		{Name: "Black.Save.Equipment.SaveClothEquipmentStruct", Hash: clothEquipHash},
		{Name: "Black.Save.Player.SavePlayerStruct", Hash: playerHash},
		{Name: "Black.Save.Ability.SaveAbilityEquipmentStruct", Hash: 0xA200000000000002},
		{Name: comradesKWTypeName, Hash: commonHash, Fields: []SchemaField{{Name: "reserved_", TypeName: "int", Size: 200}, {Name: "plantMapData_", TypeName: "Black.Save.Multiplay.SavePlantMapDataStruct", Offset: 200}}},
		{Name: "Black.Save.Multiplay.SaveChocoboDataStruct", Hash: chocoboParent},
		{Name: "Black.Save.Multiplay.SaveChocoboDataStruct.ChocoboDataStruct", Hash: chocoboChild},
	}
	return portSerializeSchema(data, types, 1)
}

func portSyntheticAvatar() []byte {
	const avatarHash uint64 = 0xA345678912345678
	const colorHash uint64 = 0xA345678912345679
	data := make([]byte, 512)
	copy(data[16:], "SYNTHETIC AVATAR: not a game save")
	portMarker(data, 64, statusHash)
	for off, val := range map[int]uint32{27: 1000, 31: 1200, 111: 100, 115: 150, 135: 20, 143: 99, 147: 31, 151: 32, 155: 33, 159: 34, 163: 5} {
		portPut32(data, 72+off, val)
	}
	portMarker(data, 256, avatarHash)
	portPut32(data, 264+1, math.Float32bits(1))
	portPut32(data, 264+5, math.Float32bits(1))
	portMarker(data, 264+73, colorHash)
	types := []SchemaType{
		{Name: "Black.Save.Multiplay.SaveAvatarStruct", Hash: 0xA345678912345670},
		{Name: "Black.Save.Player.SaveStatusStruct", Hash: statusHash},
		{Name: "Black.Save.Multiplay.SaveAvatarDataStruct", Hash: avatarHash},
		{Name: "Black.Save.Multiplay.SaveAvatarColor", Hash: colorHash},
	}
	return portSerializeSchema(data, types, 0)
}

func portEncrypted(t *testing.T, plain []byte) []byte {
	t.Helper()
	var first [16]byte
	copy(first[:], plain[:16])
	copy(first[:4], []byte{0x31, 0x42, 0x53, 0x64})
	encoded, err := encodeGameplayChain(plain, first)
	if err != nil {
		t.Fatal(err)
	}
	encrypted, err := encryptOuterLayer(encoded)
	if err != nil {
		t.Fatal(err)
	}
	return encrypted
}

func portWrite(t *testing.T, path string, data []byte) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, data, 0o600); err != nil {
		t.Fatal(err)
	}
}

func portRead(t *testing.T, path string) []byte {
	t.Helper()
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	return data
}

func portAssertOnlyChanges(t *testing.T, before, after []byte, fields map[int]int) {
	t.Helper()
	if len(before) != len(after) {
		t.Fatal("serialized size changed")
	}
	for i := range before {
		if before[i] == after[i] {
			continue
		}
		allowed := false
		for off, length := range fields {
			allowed = allowed || i >= off && i < off+length
		}
		if !allowed {
			t.Fatalf("unrequested byte changed at 0x%X", i)
		}
	}
}

func portAssertEncryptedMatches(t *testing.T, encryptedPath, plainPath string) {
	t.Helper()
	intermediate, err := decryptOuterLayer(portRead(t, encryptedPath))
	if err != nil {
		t.Fatal(err)
	}
	round, _, err := decodeGameplayChain(intermediate)
	if err != nil || !bytes.Equal(round, portRead(t, plainPath)) {
		t.Fatalf("encrypted export does not decode to edited plaintext: %v", err)
	}
}

func TestPortCLIEncryptedSaveSetRoundTrip(t *testing.T) {
	if dir := os.Getenv("FFXV_TEST_FIXTURE_DIR"); dir != "" {
		for name, plain := range map[string][]byte{"gameplay0.save": portSyntheticGameplay(), "avatar0.save": portSyntheticAvatar()} {
			portWrite(t, filepath.Join(dir, "plaintext", name), plain)
			portWrite(t, filepath.Join(dir, "encrypted", name), portEncrypted(t, plain))
		}
		portWrite(t, filepath.Join(dir, "README.txt"), []byte("SYNTHETIC TEST FIXTURES ONLY. Generated from schema contracts. Never import into a game.\n"))
	}
	t.Run("gameplay", func(t *testing.T) {
		plain := portSyntheticGameplay()
		original := portEncrypted(t, plain)
		path := filepath.Join(t.TempDir(), "gameplay0.save")
		portWrite(t, path, original)
		var opened saveSummary
		portDecode(t, portCLI(t, "open", "--input", path), &opened)
		if !opened.WasEncrypted || opened.Gil != 1234 || opened.KW == nil || *opened.KW != 200 || len(opened.Chocobos) != 1 {
			t.Fatalf("unexpected opened summary: %+v", opened)
		}
		edits := filepath.Join(t.TempDir(), "edits.json")
		portWrite(t, edits, []byte(`{"gil":7654321,"kw":4321,"chocoboEdits":[{"index":0,"level":45,"levelCap":55,"limitMaxLevel":70,"skillLevel":1,"stamina":60,"jump":80,"speed":35.25,"injuryPercent":0}]}`))
		var result applyResult
		portDecode(t, portCLI(t, "apply", "--input", opened.PlainPath, "--edits", edits), &result)
		if result.SaveStatus != "complete" || result.Verification.Result != "PASS" || result.Verification.EncryptionRoundTrip != "PASS" || result.ModdedPath == "" {
			t.Fatalf("encrypted Apply not complete: %+v", result)
		}
		if result.Summary.Gil != 7654321 || result.Summary.KW == nil || *result.Summary.KW != 4321 || result.Summary.Chocobos[0].Speed != 35.25 || !result.Summary.Chocobos[0].IsInjured {
			t.Fatal("requested edits or unrelated injury flag were not preserved")
		}
		portAssertEncryptedMatches(t, result.ModdedPath, result.EditedPlainPath)
		fields := map[int]int{80: 4, 425: 4, 488: 4, 492: 4, 496: 4, 544: 2, 546: 2, 548: 2, 550: 2, 552: 2}
		portAssertOnlyChanges(t, plain, portRead(t, result.EditedPlainPath), fields)
		if !bytes.Equal(original, portRead(t, path)) || !bytes.Equal(plain, portRead(t, opened.PlainPath)) {
			t.Fatal("Apply modified its source input")
		}
	})
	t.Run("avatar", func(t *testing.T) {
		plain := portSyntheticAvatar()
		original := portEncrypted(t, plain)
		path := filepath.Join(t.TempDir(), "avatar0.save")
		portWrite(t, path, original)
		var opened avatarStatusSummary
		portDecode(t, portCLI(t, "avatar-open", "--input", path), &opened)
		edits := filepath.Join(t.TempDir(), "avatar-edits.json")
		portWrite(t, edits, []byte(`{"hp":2000,"hpMax":2500,"mp":200,"mpMax":250,"level":30,"strength":101,"vitality":102,"magic":103,"spirit":104,"critical":15}`))
		var result avatarApplyResult
		portDecode(t, portCLI(t, "avatar-apply", "--input", opened.PlainPath, "--edits", edits), &result)
		if result.ModdedPath == "" || result.Summary.Level != 30 || result.Summary.HP != 2000 || result.Summary.LevelMax != 99 {
			t.Fatalf("avatar result wrong: %+v", result)
		}
		portAssertEncryptedMatches(t, result.ModdedPath, result.EditedPlainPath)
		fields := map[int]int{}
		for _, off := range []int{27, 31, 111, 115, 135, 147, 151, 155, 159, 163} {
			fields[72+off] = 4
		}
		portAssertOnlyChanges(t, plain, portRead(t, result.EditedPlainPath), fields)
		if !bytes.Equal(original, portRead(t, path)) || !bytes.Equal(plain, portRead(t, opened.PlainPath)) {
			t.Fatal("avatar Apply modified its source input")
		}
	})
}

func TestPortCLIRejectsInvalidApplyBeforeWriting(t *testing.T) {
	plain := portSyntheticGameplay()
	dir := t.TempDir()
	path := filepath.Join(dir, "gameplay0.save")
	portWrite(t, path, plain)
	edits := filepath.Join(t.TempDir(), "invalid.json")
	portWrite(t, edits, []byte(`{"gil":1000000000}`))
	result := portCLI(t, "apply", "--input", path, "--edits", edits)
	if result.OK || result.Error == "" {
		t.Fatal("out-of-range edit accepted")
	}
	entries, err := os.ReadDir(dir)
	if err != nil || len(entries) != 1 || !bytes.Equal(plain, portRead(t, path)) {
		t.Fatal("failed validation created output or modified input")
	}
}

func TestPortCLIPlaintextResultDoesNotClaimEncryption(t *testing.T) {
	path := filepath.Join(t.TempDir(), "gameplay0.save")
	portWrite(t, path, portSyntheticGameplay())
	edits := filepath.Join(t.TempDir(), "edits.json")
	portWrite(t, edits, []byte(`{"gil":9876}`))
	var result applyResult
	portDecode(t, portCLI(t, "apply", "--input", path, "--edits", edits), &result)
	if result.SaveStatus != "plaintext_only" || result.ModdedPath != "" || result.Verification.Result != "PLAINTEXT PASS" || result.MetadataWarning == "" {
		t.Fatalf("plaintext-only result was mislabeled: %+v", result)
	}
}
