//! Vanilla launch through an isolated native runtime. No legacy JSON is written.
use fs2::FileExt;
use md5::{Digest, Md5};
use minecraft_java_rs_core::{
    launcher::{options::{JavaOptions, LaunchOptions, LoaderConfig, MemoryConfig, ScreenConfig}, LaunchEvent, Launcher},
    models::minecraft::Authenticator,
};
use std::{fs, path::PathBuf, sync::mpsc, thread};

pub struct Request {
    pub data_root: PathBuf,
    pub game_dir: PathBuf,
    pub version: String,
    pub username: String,
    pub memory_mb: u32,
    pub java_path: Option<PathBuf>,
}
#[derive(Debug)]
pub enum Update { Status(String), Finished(String) }

/// Never silently open a modded world with vanilla when metadata is incomplete.
pub fn ensure_no_mods(game_dir: &std::path::Path) -> Result<(), String> {
    match fs::read_dir(game_dir.join("mods")) {
        Ok(entries) => for entry in entries {
            let entry = entry.map_err(|e| format!("Не удалось проверить моды: {e}"))?;
            if entry.path().extension().and_then(|x| x.to_str()).is_some_and(|x| x.eq_ignore_ascii_case("jar")) {
                return Err("В папке сборки найдены моды. Запуск такой сборки пока не поддерживается, чтобы не повредить миры.".into());
            }
        },
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {},
        Err(e) => return Err(format!("Не удалось проверить папку модов: {e}")),
    }
    Ok(())
}

pub fn valid_name(name: &str) -> bool {
    (3..=16).contains(&name.len()) && name.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'_')
}
pub fn valid_version(version: &str) -> bool {
    let parts: Vec<&str> = version.split('.').collect();
    if !(2..=3).contains(&parts.len()) || parts.iter().any(|p| p.is_empty() || p.len() > 4 || !p.bytes().all(|c| c.is_ascii_digit())) { return false; }
    let major = parts[0].parse::<u32>().unwrap_or(0);
    let minor = parts[1].parse::<u32>().unwrap_or(0);
    major > 1 || (major == 1 && minor >= 13)
}

/// Mojang's offline UUID, not the upstream library's non-standard hash.
pub fn offline_uuid(name: &str) -> String {
    let mut bytes = Md5::digest(format!("OfflinePlayer:{name}").as_bytes());
    bytes[6] = (bytes[6] & 0x0f) | 0x30;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    let h = bytes.iter().map(|b| format!("{b:02x}")).collect::<String>();
    format!("{}-{}-{}-{}-{}", &h[0..8], &h[8..12], &h[12..16], &h[16..20], &h[20..32])
}
fn absolute(path: PathBuf) -> Result<PathBuf, String> {
    if path.is_absolute() { Ok(path) } else { std::env::current_dir().map(|p| p.join(path)).map_err(|e| e.to_string()) }
}
fn options(request: Request) -> Result<LaunchOptions, String> {
    if !valid_name(&request.username) { return Err("Ник: от 3 до 16 латинских букв, цифр или _".into()); }
    if !valid_version(&request.version) { return Err("Укажите номер релизной vanilla-версии не старше 1.13 (например 1.21.1).".into()); }
    if !(512..=65536).contains(&request.memory_mb) { return Err("Память должна быть от 512 до 65536 МБ".into()); }
    let base = absolute(request.data_root)?.join("native-runtime");
    let game_directory = absolute(request.game_dir)?;
    ensure_no_mods(&game_directory)?;
    let java = match request.java_path {
        Some(path) => { let path = absolute(path)?; if !path.is_file() { return Err("Указанный файл Java не найден".into()); } Some(path) },
        None => None,
    };
    Ok(LaunchOptions {
        path: base,
        game_directory: Some(game_directory),
        version: request.version,
        authenticator: Authenticator {
            uuid: offline_uuid(&request.username), name: request.username, access_token: "0".into(),
            xbox_account: None, user_properties: None, client_id: None, client_token: None,
        },
        memory: MemoryConfig { min: "512M".into(), max: format!("{}M", request.memory_mb) },
        java: JavaOptions { path: java, ..Default::default() },
        loader: LoaderConfig::default(), screen: ScreenConfig::default(),
        timeout_secs: 45, download_concurrency: 10, verify_concurrency: 4,
        verify: true, game_args: vec![], jvm_args: vec![], instance: None, url: None,
        mcp: None, intel_enabled_mac: false, bypass_offline: false,
        skip_bundle_check: false, force_ipv4: false, dns: None,
    })
}

pub fn start(request: Request) -> Result<mpsc::Receiver<Update>, String> {
    let options = options(request)?;
    let (sender, receiver) = mpsc::channel();
    thread::Builder::new().name("minecraft-launch".into()).spawn(move || {
        let failure_sender = sender.clone();
        let result = std::panic::catch_unwind(|| run(options, sender));
        if result.is_err() { let _ = failure_sender.send(Update::Finished("Ошибка в потоке запуска. Данные аккаунтов не изменены.".into())); }
    }).map_err(|e| format!("Не удалось создать поток: {e}"))?;
    Ok(receiver)
}
fn run(options: LaunchOptions, ui: mpsc::Sender<Update>) {
    let runtime = match tokio::runtime::Builder::new_multi_thread().enable_all().build() {
        Ok(rt) => rt,
        Err(e) => { let _ = ui.send(Update::Finished(format!("Ошибка выполнения: {e}"))); return; }
    };
    let finish_ui = ui.clone();
    let outcome = runtime.block_on(async move {
        fs::create_dir_all(&options.path).map_err(|e| format!("Не удалось создать папку файлов: {e}"))?;
        let lock = fs::OpenOptions::new().read(true).write(true).create(true).open(options.path.join("launch.lock"))
            .map_err(|e| format!("Не удалось открыть блокировку запуска: {e}"))?;
        lock.try_lock_exclusive().map_err(|_| "Другая нативная копия уже запускает игру или использует файлы Minecraft".to_owned())?;
        fs::create_dir_all(options.game_dir()).map_err(|e| format!("Не удалось создать игровую папку: {e}"))?;
        let mut launcher = Launcher::new(options);
        let (tx, mut rx) = tokio::sync::mpsc::channel::<LaunchEvent>(512);
        let events_ui = ui.clone();
        tokio::spawn(async move {
            while let Some(event) = rx.recv().await {
                let message = match event {
                    LaunchEvent::Progress { downloaded, total, kind } => Some(format!("Загрузка {kind}: {downloaded} / {total}")),
                    LaunchEvent::Check { current, total, kind } => Some(format!("Проверка {kind}: {current} / {total}")),
                    LaunchEvent::Extract(_) => Some("Распаковка файлов".into()),
                    LaunchEvent::Patch(_) => Some("Подготовка файлов".into()),
                    LaunchEvent::GameDownloadFinished => Some("Файлы готовы, запускаем Minecraft…".into()),
                    // Game output can contain sensitive information; do not display or persist it.
                    _ => None,
                };
                if let Some(message) = message { let _ = events_ui.send(Update::Status(message)); }
            }
        });
        let _ = ui.send(Update::Status("Подготовка и проверка файлов Minecraft…".into()));
        let mut child = launcher.start(tx).await.map_err(|e| format!("Не удалось подготовить или запустить игру: {e}"))?;
        let _ = ui.send(Update::Status("Minecraft запущен".into()));
        let status = child.wait().await.map_err(|e| format!("Ошибка ожидания Minecraft: {e}"))?;
        drop(lock);
        if status.success() { Ok("Minecraft завершён".to_owned()) }
        else { Err(format!("Minecraft завершился с кодом {}. Проверьте Java, версию и файлы игры.", status.code().map_or_else(|| "неизвестен".into(), |n| n.to_string()))) }
    });
    let message = outcome.unwrap_or_else(|e: String| e);
    let _ = finish_ui.send(Update::Finished(message));
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test] fn offline_uuid_matches_mojang_and_legacy() {
        assert_eq!(offline_uuid("Steve"), "5627dd98-e6be-3c21-b8a8-e92344183641");
    }
    #[test] fn shared_asset_is_downloaded_once() {
        use minecraft_java_rs_core::net::downloader::{deduplicate, DownloadItem};
        let item = DownloadItem { path: "assets/aa/hash".into(), folder: "assets/aa".into(), name: "hash".into(), url: "https://example.test/a".into(), size: 10, r#type: None, sha1: Some("abc".into()) };
        assert_eq!(deduplicate(vec![item.clone(), item.clone()]).unwrap().len(), 1);
        let mut conflicting = item.clone(); conflicting.sha1 = Some("other".into());
        assert!(deduplicate(vec![item, conflicting]).is_err());
    }
    #[test] fn java_paths_and_links_cannot_escape_runtime() {
        use minecraft_java_rs_core::game::java::{safe_java_link, safe_java_path};
        assert!(safe_java_path("lib/server/libjvm.so"));
        assert!(!safe_java_path("../saves/level.dat"));
        assert!(!safe_java_path("lib/../../outside"));
        assert!(!safe_java_path("C:\\Windows\\x"));
        assert!(safe_java_link("lib/foo", "../bin/java"));
        assert!(!safe_java_link("lib/foo", "../../outside"));
        assert!(!safe_java_link("lib/foo", "/etc/passwd"));
    }
    #[test] fn validates_inputs() {
        assert!(valid_name("Player_123")); assert!(!valid_name("../oops")); assert!(!valid_name("Я"));
        assert!(valid_version("1.21.1")); assert!(valid_version("26.1"));
        assert!(!valid_version("1.12.2")); assert!(!valid_version("../x")); assert!(!valid_version("fabric-loader-1.21"));
    }
    #[test]
    fn blocks_unknown_modded_worlds() {
        use std::time::{SystemTime, UNIX_EPOCH};
        let root = std::env::temp_dir().join(format!("alt-native-mods-{}-{}", std::process::id(), SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos()));
        fs::create_dir_all(root.join("mods")).unwrap();
        assert!(ensure_no_mods(&root).is_ok());
        fs::write(root.join("mods/example.JAR"), b"test").unwrap();
        assert!(ensure_no_mods(&root).is_err());
        fs::remove_dir_all(root).unwrap();
    }
    #[cfg(target_os = "linux")]
    #[test]
    #[ignore = "downloads and launches Minecraft from official servers; requires X11/OpenGL"]
    fn real_vanilla_install_and_start() {
        use std::{sync::{Arc, Mutex}, time::{Duration, SystemTime, UNIX_EPOCH}};
        let root = std::env::temp_dir().join(format!("alternate-real-minecraft-{}-{}", std::process::id(), SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos()));
        let game = root.join("world");
        fs::create_dir_all(&game).unwrap();
        let opts = options(Request { data_root: root.clone(), game_dir: game, version: "1.20.4".into(), username: "Player".into(), memory_mb: 2048, java_path: None }).unwrap();
        let rt = tokio::runtime::Builder::new_multi_thread().enable_all().build().unwrap();
        let logs: Arc<Mutex<Vec<String>>> = Arc::new(Mutex::new(Vec::new()));
        let rendered = Arc::new(std::sync::atomic::AtomicBool::new(false));
        let result: Result<(), String> = rt.block_on(async {
            let (tx, mut rx) = tokio::sync::mpsc::channel(512);
            let collector = logs.clone();
            let started = rendered.clone();
            tokio::spawn(async move {
                while let Some(event) = rx.recv().await {
                    if let LaunchEvent::Data(line) | LaunchEvent::Error(line) = event {
                        if line.contains("Created:") && line.contains("minecraft:textures/atlas/") {
                            started.store(true, std::sync::atomic::Ordering::Relaxed);
                        }
                        let mut logs = collector.lock().unwrap();
                        if logs.len() == 80 { logs.remove(0); }
                        logs.push(line);
                    }
                }
            });
            let mut launcher = Launcher::new(opts);
            tokio::time::timeout(Duration::from_secs(600), launcher.download_game(tx.clone())).await
                .map_err(|_| "Minecraft download timed out".to_owned())?
                .map_err(|e| format!("Minecraft download failed: {e}"))?;
            let mut child = launcher.launch(tx).await.map_err(|e| format!("Java spawn failed: {e}"))?;
            tokio::time::sleep(Duration::from_secs(45)).await;
            let exited = child.try_wait().map_err(|e| e.to_string())?;
            if exited.is_none() { let _ = child.kill().await; let _ = child.wait().await; }
            if let Some(status) = exited { return Err(format!("Minecraft exited early: {status}")); }
            if !rendered.load(std::sync::atomic::Ordering::Relaxed) { return Err("Minecraft process was alive but no rendered atlas was observed".into()); }
            Ok(())
        });
        if result.is_err() { eprintln!("Game output: {}", logs.lock().unwrap().join("\n")); }
        let _ = fs::remove_dir_all(root);
        result.unwrap();
    }
    #[cfg(unix)]
    #[test] fn cached_game_spawns_java_with_legacy_world_and_uuid() {
        use std::{os::unix::fs::PermissionsExt, time::{SystemTime, UNIX_EPOCH}};
        let root = std::env::temp_dir().join(format!("alt-native-launch-{}-{}", std::process::id(), SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos()));
        let game = root.join("instances/inst_1/game");
        let cache = root.join("native-runtime");
        fs::create_dir_all(&game).unwrap(); fs::create_dir_all(&cache).unwrap();
        let java = root.join("fake-java");
        fs::write(&java, "#!/bin/sh\nprintf '%s\\n' \"$@\" > args.txt\npwd > cwd.txt\n").unwrap();
        fs::set_permissions(&java, fs::Permissions::from_mode(0o700)).unwrap();
        let request = Request { data_root: root.clone(), game_dir: game.clone(), version: "1.20.4".into(), username: "Steve".into(), memory_mb: 2048, java_path: Some(java.clone()) };
        let options = options(request).unwrap();
        let data = serde_json::json!({
            "minecraftJson": {"id":"1.20.4", "type":"release", "assets":"16", "libraries":[], "mainClass":"example.Main", "minecraftArguments":"--username ${auth_player_name} --gameDir ${game_directory} --uuid ${auth_uuid}"},
            "minecraftVersion":"1.20.4", "minecraftJava":{"files":[], "path":java}
        });
        fs::write(cache.join("gameData.json"), data.to_string()).unwrap();
        let rt = tokio::runtime::Builder::new_multi_thread().enable_all().build().unwrap();
        rt.block_on(async {
            let launcher = Launcher::new(options);
            let (tx, _rx) = tokio::sync::mpsc::channel(64);
            let mut child = launcher.launch(tx).await.unwrap();
            assert!(child.wait().await.unwrap().success());
        });
        let args = fs::read_to_string(game.join("args.txt")).unwrap();
        assert!(args.contains("Steve")); assert!(args.contains("5627dd98-e6be-3c21-b8a8-e92344183641"));
        assert!(args.contains(game.to_str().unwrap()));
        assert_eq!(fs::read_to_string(game.join("cwd.txt")).unwrap().trim(), game.to_str().unwrap());
        fs::remove_dir_all(root).unwrap();
    }
}
