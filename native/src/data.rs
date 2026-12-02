//! Read-only adapter for the existing launcher's data. Never writes or migrates files.
use serde_json::Value;
use std::{env, fs, io, path::{Component, Path, PathBuf}};

#[derive(Default, Debug)]
pub struct Library {
    pub accounts: Vec<Account>,
    pub active_id: String,
    pub instances: Vec<Instance>,
    pub worlds: Vec<World>,
    pub recent: Vec<Recent>,
    pub warnings: Vec<String>,
}
#[derive(Debug)]
pub struct Account { pub id: String, pub name: String, pub kind: String }
#[derive(Debug)]
pub struct Instance { pub id: String, pub name: String, pub version: String, pub loader: String }
#[derive(Debug)]
pub struct World { pub name: String, pub location: String }
#[derive(Debug)]
pub struct Recent { pub label: String, pub detail: String }

pub fn data_dir() -> Result<PathBuf, String> {
    if let Some(path) = env::var_os("ALTERNATE_LAUNCHER_HOME").filter(|p| !p.is_empty()) { return Ok(path.into()); }
    if cfg!(windows) {
        if let Some(path) = env::var_os("APPDATA").filter(|p| !p.is_empty()) { return Ok(PathBuf::from(path).join("AlternateLauncher")); }
        return env::var_os("USERPROFILE").map(|p| PathBuf::from(p).join("AppData/Roaming/AlternateLauncher"))
            .ok_or_else(|| "Не удалось определить папку профиля Windows".to_owned());
    }
    env::var_os("HOME").map(|p| PathBuf::from(p).join(".alternate-launcher"))
        .ok_or_else(|| "Не удалось определить домашнюю папку".to_owned())
}

fn read_json(root: &Path, name: &str, warnings: &mut Vec<String>) -> Option<Value> {
    match fs::read(root.join(name)) {
        Ok(bytes) => match serde_json::from_slice(&bytes) {
            Ok(value) => Some(value),
            Err(e) => { warnings.push(format!("{name}: некорректный JSON ({e})")); None }
        },
        Err(e) if e.kind() == io::ErrorKind::NotFound => None,
        Err(e) => { warnings.push(format!("{name}: {e}")); None }
    }
}
fn text<'a>(v: &'a Value, key: &str) -> &'a str { v.get(key).and_then(Value::as_str).unwrap_or("") }
fn worlds(root: &Path, location: &str, output: &mut Vec<World>, warnings: &mut Vec<String>) {
    let saves = root.join("saves");
    let entries = match fs::read_dir(&saves) {
        Ok(e) => e,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return,
        Err(e) => { warnings.push(format!("Не удалось прочитать миры ({location}): {e}")); return; }
    };
    for entry in entries {
        match entry {
            Ok(entry) => {
                let name = entry.file_name().to_string_lossy().into_owned();
                if !name.starts_with('.') && entry.path().is_dir() {
                    output.push(World { name, location: location.to_owned() });
                }
            }
            Err(e) => warnings.push(format!("Не удалось прочитать запись мира ({location}): {e}")),
        }
    }
}
pub fn safe_id(id: &str) -> bool {
    let mut components = Path::new(id).components();
    matches!(components.next(), Some(Component::Normal(_))) && components.next().is_none()
        && !id.contains(['/', '\\']) && id != "." && id != ".."
}

impl Library {
    pub fn load(root: &Path) -> Self {
        let mut lib = Self::default();
        let settings = read_json(root, "settings.json", &mut lib.warnings);
        let global = match settings.as_ref().and_then(|v| v.get("gameDir")).and_then(Value::as_str) {
            Some(dir) if !dir.is_empty() => PathBuf::from(dir),
            _ => root.join("game"),
        };
        if settings.as_ref().is_some_and(|v| !v.is_object()) { lib.warnings.push("settings.json: ожидался объект".into()); }
        if let Some(value) = read_json(root, "accounts.json", &mut lib.warnings) {
            lib.active_id = text(&value, "activeId").to_owned();
            if let Some(accounts) = value.get("accounts").and_then(Value::as_array) {
                for account in accounts {
                    lib.accounts.push(Account { id: text(account, "id").into(), name: text(account, "name").into(), kind: text(account, "type").into() });
                }
            } else { lib.warnings.push("accounts.json: отсутствует список accounts".into()); }
        }
        worlds(&global, "Основная игра", &mut lib.worlds, &mut lib.warnings);
        let native_worlds = root.join("native-worlds");
        match fs::read_dir(&native_worlds) {
            Ok(entries) => for entry in entries {
                match entry {
                    Ok(entry) if entry.path().is_dir() => {
                        let version = entry.file_name().to_string_lossy().into_owned();
                        worlds(&entry.path(), &format!("Новая игра {version}"), &mut lib.worlds, &mut lib.warnings);
                    }
                    Ok(_) => {},
                    Err(e) => lib.warnings.push(format!("Не удалось прочитать папку новых игр: {e}")),
                }
            },
            Err(e) if e.kind() == io::ErrorKind::NotFound => {},
            Err(e) => lib.warnings.push(format!("Не удалось прочитать новые игры: {e}")),
        }
        if let Some(value) = read_json(root, "instances.json", &mut lib.warnings) {
            if let Some(instances) = value.as_array() {
                for instance in instances {
                    let id = text(instance, "id");
                    let name = text(instance, "name");
                    let label = if name.is_empty() { id } else { name };
                    lib.instances.push(Instance { id: id.into(), name: label.into(), version: text(instance, "version").into(), loader: text(instance, "loader").into() });
                    if safe_id(id) { worlds(&root.join("instances").join(id).join("game"), label, &mut lib.worlds, &mut lib.warnings); }
                    else { lib.warnings.push(format!("Сборка «{label}»: небезопасный идентификатор, миры пропущены")); }
                }
            } else { lib.warnings.push("instances.json: ожидался массив".into()); }
        }
        if let Some(value) = read_json(root, "quickplay.json", &mut lib.warnings) {
            if let Some(history) = value.get("history").and_then(Value::as_array) {
                lib.recent = history.iter().take(3).map(|entry| Recent {
                    label: text(entry, "label").to_owned(), detail: text(entry, "detail").to_owned(),
                }).filter(|entry| !entry.label.is_empty()).collect();
            }
        }
        lib.worlds.sort_by(|a, b| (&a.location, &a.name).cmp(&(&b.location, &b.name)));
        lib
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};
    fn temp() -> PathBuf {
        let p = env::temp_dir().join(format!("alternate-native-{}-{}", std::process::id(), SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos()));
        fs::create_dir_all(&p).unwrap(); p
    }
    #[test]
    fn reads_legacy_data_without_touching_it() {
        let root = temp();
        fs::create_dir_all(root.join("game/saves/world" )).unwrap();
        fs::create_dir_all(root.join("instances/inst_1/game/saves/other")).unwrap();
        let accounts = r#"{"activeId":"a","accounts":[{"id":"a","name":"Steve","type":"offline","accessToken":"secret","future":42}]}"#;
        fs::write(root.join("accounts.json"), accounts).unwrap();
        fs::write(root.join("instances.json"), r#"[{"id":"inst_1","name":"Modded","version":"1.20.1","loader":"fabric","extra":true}]"#).unwrap();
        let lib = Library::load(&root);
        assert_eq!(lib.accounts[0].name, "Steve"); assert_eq!(lib.active_id, "a");
        assert_eq!(lib.instances[0].version, "1.20.1"); assert_eq!(lib.worlds.len(), 2);
        assert!(lib.warnings.is_empty()); assert_eq!(fs::read_to_string(root.join("accounts.json")).unwrap(), accounts);
        fs::remove_dir_all(root).unwrap();
    }
    #[test]
    fn reads_legacy_recent_history_without_changes() {
        let root = temp();
        let json = r#"{"history":[{"label":"Мир","detail":"1.20.4","type":"world"},{"label":"Сервер"},{"label":"Сборка"},{"label":"Четвёртая"}]}"#;
        fs::write(root.join("quickplay.json"), json).unwrap();
        let lib = Library::load(&root);
        assert_eq!(lib.recent.len(), 3);
        assert_eq!(lib.recent[0].label, "Мир");
        assert_eq!(lib.recent[0].detail, "1.20.4");
        assert_eq!(fs::read_to_string(root.join("quickplay.json")).unwrap(), json);
        fs::remove_dir_all(root).unwrap();
    }
    #[test]
    fn invalid_files_and_unsafe_instance_id_are_reported() {
        let root = temp();
        fs::write(root.join("settings.json"), "not json").unwrap();
        fs::write(root.join("instances.json"), r#"[{"id":"../outside","name":"Bad"}]"#).unwrap();
        let lib = Library::load(&root);
        assert_eq!(lib.warnings.len(), 2); assert_eq!(lib.instances.len(), 1);
        assert_eq!(fs::read_to_string(root.join("settings.json")).unwrap(), "not json");
        fs::remove_dir_all(root).unwrap();
    }
    #[test]
    fn custom_game_directory_is_respected() {
        let root = temp(); let custom = root.join("custom");
        fs::create_dir_all(custom.join("saves/custom-world")).unwrap();
        fs::write(root.join("settings.json"), serde_json::json!({"gameDir":custom}).to_string()).unwrap();
        assert_eq!(Library::load(&root).worlds[0].name, "custom-world");
        fs::remove_dir_all(root).unwrap();
    }
}
