//! Native-only settings. Legacy files are read as defaults and never overwritten.
use serde_json::{json, Value};
use std::{fs, io::Write, path::Path};
const FILE: &str = "native-settings.json";

#[derive(Debug, Clone)]
pub struct Preferences { pub version: String, pub username: String, pub memory_mb: u32, pub java_path: String }
impl Default for Preferences {
    fn default() -> Self { Self { version: "1.21.1".into(), username: "Player".into(), memory_mb: 4096, java_path: String::new() } }
}
fn read_object(path: &Path) -> Result<Option<Value>, String> {
    match fs::read(path) {
        Ok(bytes) => {
            let v: Value = serde_json::from_slice(&bytes).map_err(|e| format!("{}: {e}", path.display()))?;
            if !v.is_object() { return Err(format!("{}: ожидался объект JSON", path.display())); }
            Ok(Some(v))
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(format!("{}: {e}", path.display())),
    }
}
pub fn load(root: &Path, active_offline: Option<&str>) -> Result<Preferences, String> {
    let mut p = Preferences::default();
    if let Some(name) = active_offline.filter(|v| crate::launch::valid_name(v)) { p.username = name.into(); }
    if let Some(v) = read_object(&root.join("settings.json"))? {
        if let Some(n) = v.pointer("/memory/max").and_then(Value::as_u64).filter(|n| (512..=65536).contains(n)) { p.memory_mb = n as u32; }
        if let Some(path) = v.get("javaPath").and_then(Value::as_str) { p.java_path = path.into(); }
    }
    if let Some(v) = read_object(&root.join(FILE))? {
        if let Some(n) = v.get("memoryMb").and_then(Value::as_u64).filter(|n| (512..=65536).contains(n)) { p.memory_mb = n as u32; }
        if let Some(path) = v.get("javaPath").and_then(Value::as_str) { p.java_path = path.into(); }
        if let Some(name) = v.get("username").and_then(Value::as_str).filter(|v| crate::launch::valid_name(v)) { p.username = name.into(); }
        if let Some(version) = v.get("version").and_then(Value::as_str).filter(|v| crate::launch::valid_version(v)) { p.version = version.into(); }
    }
    Ok(p)
}
pub fn save(root: &Path, p: &Preferences) -> Result<(), String> {
    if !crate::launch::valid_name(&p.username) { return Err("Ник: от 3 до 16 латинских букв, цифр или _".into()); }
    if !crate::launch::valid_version(&p.version) { return Err("Укажите номер релизной vanilla-версии не старше 1.13".into()); }
    if !(512..=65536).contains(&p.memory_mb) { return Err("Память должна быть от 512 до 65536 МБ".into()); }
    fs::create_dir_all(root).map_err(|e| format!("Не удалось создать папку настроек: {e}"))?;
    let path = root.join(FILE);
    let mut value = read_object(&path)?.unwrap_or_else(|| json!({}));
    value["version"] = json!(p.version); value["username"] = json!(p.username);
    value["memoryMb"] = json!(p.memory_mb); value["javaPath"] = json!(p.java_path);
    let mut temp = tempfile::NamedTempFile::new_in(root).map_err(|e| format!("Не удалось создать временный файл: {e}"))?;
    serde_json::to_writer_pretty(&mut temp, &value).map_err(|e| format!("Ошибка записи настроек: {e}"))?;
    temp.write_all(b"\n").and_then(|_| temp.as_file().sync_all()).map_err(|e| format!("Ошибка сохранения настроек: {e}"))?;
    temp.persist(&path).map_err(|e| format!("Не удалось заменить настройки: {}", e.error))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn legacy_defaults_and_native_overrides_round_trip_without_legacy_writes() {
        let root = tempfile::tempdir().unwrap();
        let legacy = r#"{"memory":{"min":1024,"max":8192},"javaPath":"custom-java","future":"keep"}"#;
        fs::write(root.path().join("settings.json"), legacy).unwrap();
        let mut p = load(root.path(), Some("Steve")).unwrap();
        assert_eq!(p.memory_mb, 8192); assert_eq!(p.java_path, "custom-java"); assert_eq!(p.username, "Steve");
        p.version = "1.20.4".into(); p.memory_mb = 2048; save(root.path(), &p).unwrap();
        let restored = load(root.path(), None).unwrap();
        assert_eq!(restored.username, "Steve"); assert_eq!(restored.version, "1.20.4"); assert_eq!(restored.memory_mb, 2048);
        assert_eq!(fs::read_to_string(root.path().join("settings.json")).unwrap(), legacy);
    }
    #[test]
    fn refuses_to_overwrite_invalid_native_json_and_preserves_extra_keys() {
        let root = tempfile::tempdir().unwrap(); let path = root.path().join(FILE);
        fs::write(&path, "not json").unwrap();
        assert!(save(root.path(), &Preferences::default()).is_err());
        assert_eq!(fs::read_to_string(&path).unwrap(), "not json");
        fs::write(&path, r#"{"future":42}"#).unwrap(); save(root.path(), &Preferences::default()).unwrap();
        let value: Value = serde_json::from_slice(&fs::read(path).unwrap()).unwrap(); assert_eq!(value["future"], 42);
    }
}
