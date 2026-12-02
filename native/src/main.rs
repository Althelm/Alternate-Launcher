#![cfg_attr(target_os = "windows", windows_subsystem = "windows")]
mod data;
mod launch;
mod preferences;
mod versions;
mod widgets;

use data::{data_dir, Library};
use eframe::egui::{self, vec2, Color32, FontData, FontDefinitions, FontFamily, RichText, Stroke, TextureHandle, Vec2};
use std::path::{Path, PathBuf};
use widgets::{bold, regular, strong, text, Icon, BG, BORDER, MUTED, ORANGE, SIDE, SURFACE, TEXT};

#[derive(Clone, Copy, PartialEq)]
enum Page { Home, Versions, Instances, Worlds, Accounts, Launch }
impl Page {
    fn title(self) -> &'static str { match self {
        Self::Home => "Главная", Self::Versions => "Версии", Self::Instances => "Сборки",
        Self::Worlds => "Миры", Self::Accounts => "Аккаунты", Self::Launch => "Запуск",
    }}
}

struct App {
    root: PathBuf,
    library: Library,
    page: Page,
    username: String,
    version: String,
    selected_instance: Option<String>,
    memory_mb: u32,
    java_path: String,
    status: String,
    settings_status: String,
    catalogue: Option<versions::Catalogue>,
    catalogue_status: String,
    catalogue_rx: Option<std::sync::mpsc::Receiver<Result<versions::Catalogue, String>>>,
    launch_rx: Option<std::sync::mpsc::Receiver<launch::Update>>,
    hero: TextureHandle,
    logo: TextureHandle,
}

/// Keep arbitrary legacy names from stretching the launch controls off-screen.
fn shorten(value: &str, max_chars: usize) -> String {
    if value.chars().count() <= max_chars { return value.to_owned(); }
    let mut result: String = value.chars().take(max_chars.saturating_sub(1)).collect();
    result.push('…');
    result
}

/// Constructing a launch request stays independent from the visual layout.
fn launch_request(root: &Path, library: &Library, selected_instance: Option<&str>, version: &str, username: &str, memory_mb: u32, java_path: &str) -> Result<launch::Request, String> {
    let (version, game_dir) = if let Some(id) = selected_instance {
        let instance = library.instances.iter().find(|i| i.id == id).ok_or("Сборка не найдена; обновите библиотеку")?;
        if !data::safe_id(&instance.id) { return Err("Небезопасный идентификатор сборки".into()); }
        if !instance.loader.is_empty() { return Err("Сборки с загрузчиками пока не поддерживаются".into()); }
        let dir = root.join("instances").join(&instance.id).join("game");
        launch::ensure_no_mods(&dir)?;
        (instance.version.clone(), dir)
    } else {
        let version = version.trim().to_owned();
        (version.clone(), root.join("native-worlds").join(version))
    };
    Ok(launch::Request { data_root: root.to_owned(), game_dir, version, username: username.trim().into(), memory_mb,
        java_path: if java_path.trim().is_empty() { None } else { Some(java_path.trim().into()) } })
}

fn texture(ctx: &egui::Context, name: &str, bytes: &[u8]) -> TextureHandle {
    let image = image::load_from_memory(bytes).expect("bundled launcher artwork is valid").to_rgba8();
    let size = [image.width() as usize, image.height() as usize];
    ctx.load_texture(name, egui::ColorImage::from_rgba_unmultiplied(size, image.as_raw()), egui::TextureOptions::LINEAR)
}

impl App {
    fn new(cc: &eframe::CreationContext<'_>, root: PathBuf) -> Self {
        let mut fonts = FontDefinitions::default();
        for (name, bytes) in [
            ("onest-latin", &include_bytes!("../assets/onest-latin-400-normal.ttf")[..]),
            ("onest-cyrillic", &include_bytes!("../assets/onest-cyrillic-400-normal.ttf")[..]),
            ("onest-latin-bold", &include_bytes!("../assets/onest-latin-700-normal.ttf")[..]),
            ("onest-cyrillic-bold", &include_bytes!("../assets/onest-cyrillic-700-normal.ttf")[..]),
            ("dejavu", &include_bytes!("../assets/DejaVuSans.ttf")[..]),
        ] { fonts.font_data.insert(name.into(), FontData::from_static(bytes)); }
        fonts.families.insert(FontFamily::Proportional, vec!["onest-latin".into(), "onest-cyrillic".into(), "dejavu".into()]);
        fonts.families.insert(FontFamily::Name("onest-bold".into()), vec!["onest-latin-bold".into(), "onest-cyrillic-bold".into(), "dejavu".into()]);
        cc.egui_ctx.set_fonts(fonts);
        let mut style = (*cc.egui_ctx.style()).clone();
        style.visuals = egui::Visuals::dark();
        style.visuals.panel_fill = BG;
        style.visuals.window_fill = SURFACE;
        style.visuals.override_text_color = Some(TEXT);
        style.visuals.selection.bg_fill = Color32::from_rgb(114, 52, 32);
        style.visuals.selection.stroke = Stroke::new(1.5_f32, ORANGE);
        style.visuals.widgets.inactive.bg_fill = Color32::from_rgb(25, 27, 28);
        style.visuals.widgets.inactive.bg_stroke = Stroke::new(1.0_f32, BORDER);
        style.visuals.widgets.hovered.bg_fill = Color32::from_rgb(48, 50, 51);
        style.visuals.widgets.hovered.bg_stroke = Stroke::new(1.0_f32, Color32::from_rgb(135, 139, 136));
        style.visuals.widgets.active.bg_fill = Color32::from_rgb(53, 46, 43);
        style.visuals.widgets.active.bg_stroke = Stroke::new(1.5_f32, ORANGE);
        style.spacing.item_spacing = vec2(8., 8.);
        style.spacing.button_padding = vec2(10., 6.);
        style.spacing.interact_size.y = 32.;
        cc.egui_ctx.set_style(style);
        let library = Library::load(&root);
        let active = library.accounts.iter().find(|a| a.id == library.active_id && a.kind == "offline").map(|a| a.name.as_str());
        let (prefs, settings_status) = match preferences::load(&root, active) {
            Ok(prefs) => (prefs, String::new()),
            Err(error) => (preferences::Preferences::default(), format!("Не удалось прочитать настройки: {error}")),
        };
        Self { root, library, page: Page::Home, username: prefs.username, version: prefs.version, selected_instance: None,
            memory_mb: prefs.memory_mb, java_path: prefs.java_path, status: String::new(), settings_status,
            catalogue: None, catalogue_status: String::new(), catalogue_rx: None, launch_rx: None,
            hero: texture(&cc.egui_ctx, "hero", include_bytes!("../assets/hero.jpg")),
            logo: texture(&cc.egui_ctx, "logo", include_bytes!("../assets/logo.png")) }
    }

    fn refresh_catalogue(&mut self) {
        match versions::refresh() {
            Ok(rx) => { self.catalogue_status = "Загружаем список Mojang…".into(); self.catalogue_rx = Some(rx); }
            Err(error) => self.catalogue_status = error,
        }
    }
    fn poll_catalogue(&mut self, ctx: &egui::Context) {
        if let Some(rx) = &self.catalogue_rx {
            match rx.try_recv() {
                Ok(Ok(catalogue)) => { self.catalogue_status = format!("Доступно релизов: {}", catalogue.releases.len()); self.catalogue = Some(catalogue); self.catalogue_rx = None; }
                Ok(Err(error)) => { self.catalogue_status = error; self.catalogue_rx = None; }
                Err(std::sync::mpsc::TryRecvError::Disconnected) => { self.catalogue_status = "Поток загрузки списка завершился с ошибкой".into(); self.catalogue_rx = None; }
                Err(std::sync::mpsc::TryRecvError::Empty) => ctx.request_repaint_after(std::time::Duration::from_millis(150)),
            }
        }
    }
    fn save_preferences(&mut self) {
        let prefs = preferences::Preferences { version: self.version.trim().into(), username: self.username.trim().into(), memory_mb: self.memory_mb, java_path: self.java_path.trim().into() };
        self.settings_status = match preferences::save(&self.root, &prefs) {
            Ok(()) => "Настройки нативной версии сохранены".into(),
            Err(error) => format!("Настройки не сохранены: {error}"),
        };
    }
    fn begin_launch(&mut self) {
        match launch_request(&self.root, &self.library, self.selected_instance.as_deref(), &self.version, &self.username, self.memory_mb, &self.java_path).and_then(launch::start) {
            Ok(rx) => { self.status = "Подготовка и проверка файлов…".into(); self.launch_rx = Some(rx); }
            Err(error) => self.status = error,
        }
    }
    fn poll_launch(&mut self, ctx: &egui::Context) {
        let mut finished = false;
        if let Some(rx) = &self.launch_rx {
            for update in rx.try_iter() {
                match update {
                    launch::Update::Status(message) => self.status = message,
                    launch::Update::Finished(message) => { self.status = message; finished = true; }
                }
            }
            ctx.request_repaint_after(std::time::Duration::from_millis(150));
        }
        if finished { self.launch_rx = None; self.library = Library::load(&self.root); }
    }
    fn heading(ui: &mut egui::Ui, overline: &str, title: &str, detail: &str) {
        ui.label(RichText::new(overline).font(bold(10.)).color(MUTED));
        ui.add_space(1.);
        ui.label(strong(title, 27.));
        if !detail.is_empty() { ui.label(RichText::new(detail).font(regular(13.)).color(MUTED)); }
        ui.add_space(16.);
    }
    fn section_title(ui: &mut egui::Ui, title: &str, sub: &str) {
        ui.label(strong(title, 17.));
        ui.add_space(2.);
        ui.label(RichText::new(sub).font(regular(12.)).color(MUTED));
        ui.add_space(10.);
    }
    fn row(ui: &mut egui::Ui, title: &str, subtitle: &str) {
        egui::Frame::none().fill(SURFACE).stroke(Stroke::new(1.0_f32, BORDER)).rounding(4.).inner_margin(14.).show(ui, |ui| {
            ui.set_min_width((ui.available_width() - 28.).max(0.));
            ui.label(strong(title, 14.));
            ui.label(RichText::new(subtitle).font(regular(12.)).color(MUTED));
        });
        ui.add_space(4.);
    }
    fn sidebar(&mut self, ctx: &egui::Context) {
        egui::SidePanel::left("navigation").resizable(false).exact_width(177.).frame(
            egui::Frame::none().fill(SIDE).stroke(Stroke::new(1.0_f32, Color32::from_rgb(45, 47, 48))).inner_margin(10.)
        ).show(ctx, |ui| {
            ui.add_space(2.);
            ui.add(egui::Image::new((self.logo.id(), vec2(138., 32.))));
            ui.add_space(11.);
            ui.separator();
            ui.add_space(8.);
            let nav_height = (ui.available_height() - 34.).max(30.);
            egui::ScrollArea::vertical().id_source("sidebar-scroll").max_height(nav_height).show(ui, |ui| {
                ui.label(RichText::new("ИГРА").font(bold(9.)).color(MUTED));
                ui.add_space(5.);
                for (page, label, icon) in [(Page::Home, "Главная", Icon::Home), (Page::Versions, "Версии", Icon::Versions)] {
                    if widgets::nav(ui, label, icon, self.page == page, true) { self.page = page; }
                }
                widgets::nav(ui, "Мастерская", Icon::Puzzle, false, false);
                for (page, label, icon) in [(Page::Instances, "Сборки", Icon::Box), (Page::Worlds, "Миры", Icon::World)] {
                    if widgets::nav(ui, label, icon, self.page == page, true) { self.page = page; }
                }
                widgets::nav(ui, "Быстрая игра", Icon::Bolt, false, false);
                widgets::nav(ui, "Друзья", Icon::Friends, false, false);
                ui.add_space(8.);
                ui.label(RichText::new("ЛАУНЧЕР").font(bold(9.)).color(MUTED));
                ui.add_space(5.);
                for (page, label, icon) in [(Page::Accounts, "Аккаунты", Icon::User), (Page::Launch, "Запуск", Icon::Sliders)] {
                    if widgets::nav(ui, label, icon, self.page == page, true) { self.page = page; }
                }
                widgets::nav(ui, "Проверка файлов", Icon::Shield, false, false);
                widgets::nav(ui, "Настройки", Icon::Settings, false, false);
            });
            ui.with_layout(egui::Layout::bottom_up(egui::Align::LEFT), |ui| {
                ui.label(RichText::new("●  NATIVE · РАННЯЯ ВЕРСИЯ").font(regular(9.)).color(MUTED));
            });
        });
    }
    fn topbar(&mut self, ctx: &egui::Context) {
        egui::TopBottomPanel::top("topbar").exact_height(42.).frame(egui::Frame::none().fill(SIDE).stroke(Stroke::new(1.0_f32, Color32::from_rgb(45,47,48))).inner_margin(egui::Margin::symmetric(20., 5.))).show(ctx, |ui| {
            ui.horizontal(|ui| {
                ui.label(strong(self.page.title(), 12.));
                ui.with_layout(egui::Layout::right_to_left(egui::Align::Center), |ui| {
                    if ui.add(egui::Button::new(text(&self.username, 12.)).fill(SURFACE).stroke(Stroke::new(1.0_f32, BORDER))).clicked() { self.page = Page::Accounts; }
                    ui.label(RichText::new("ОФЛАЙН").font(bold(9.)).color(MUTED));
                });
            });
        });
    }
    fn choice(&mut self, ui: &mut egui::Ui, width: f32) {
        ui.label(RichText::new("Версия или сборка").font(bold(11.)).color(MUTED));
        let selection = self.selected_instance.as_ref().and_then(|id| self.library.instances.iter().find(|i| &i.id == id))
            .map(|i| format!("{}  ·  {}", i.name, i.version)).unwrap_or_else(|| format!("Minecraft {}", self.version));
        let selection = shorten(&selection, 25);
        egui::ComboBox::from_id_source("play-choice").width(width).selected_text(selection).show_ui(ui, |ui| {
            ui.selectable_value(&mut self.selected_instance, None, shorten(&format!("Minecraft {}  ·  новая игра", self.version), 48));
            for instance in &self.library.instances { ui.selectable_value(&mut self.selected_instance, Some(instance.id.clone()), shorten(&format!("{}  ·  {}", instance.name, instance.version), 48)).on_hover_text(format!("{}  ·  {}", instance.name, instance.version)); }
        });
    }
    fn profile(&mut self, ui: &mut egui::Ui, width: f32) {
        ui.label(RichText::new("Офлайн-аккаунт").font(bold(11.)).color(MUTED));
        ui.add_sized([width, 32.], egui::TextEdit::singleline(&mut self.username).hint_text("Ник игрока"));
    }
    fn play_button(&mut self, ui: &mut egui::Ui) {
        let label = if self.launch_rx.is_some() { "Подготовка…" } else { "▶  Играть" };
        let button = egui::Button::new(RichText::new(label).font(bold(14.)).color(Color32::WHITE)).fill(ORANGE).rounding(4.);
        if ui.add_enabled(self.launch_rx.is_none(), button.min_size(vec2(155., 38.))).clicked() { self.begin_launch(); }
    }
    fn launch_strip(&mut self, ui: &mut egui::Ui, width: f32) {
        egui::Frame::none().fill(SURFACE).stroke(Stroke::new(1.0_f32, BORDER)).rounding(4.).inner_margin(20.).show(ui, |ui| {
            ui.set_min_width((width - 40.).max(0.));
            ui.add_enabled_ui(self.launch_rx.is_none(), |ui| {
                if width >= 730. {
                    ui.horizontal(|ui| {
                        ui.vertical(|ui| self.choice(ui, (width * 0.31).clamp(200., 345.)));
                        ui.add_space(10.);
                        ui.vertical(|ui| self.profile(ui, 165.));
                        let spare = (ui.available_width() - 165.).max(0.);
                        ui.add_space(spare);
                        ui.vertical(|ui| { ui.add_space(16.); self.play_button(ui); });
                    });
                } else {
                    self.choice(ui, (ui.available_width()-18.).max(140.));
                    ui.add_space(8.);
                    ui.horizontal(|ui| { ui.vertical(|ui| self.profile(ui, 150.)); ui.vertical(|ui| { ui.add_space(16.); self.play_button(ui); }); });
                }
            });
            if let Some(id) = &self.selected_instance {
                if let Some(instance) = self.library.instances.iter().find(|i| &i.id == id) {
                    ui.add_space(8.);
                    let info = if instance.loader.is_empty() { "Будет использована существующая игровая папка. Игра может изменять её миры." } else { "Сборки с загрузчиками ещё не поддерживаются." };
                    ui.label(RichText::new(info).font(regular(11.5)).color(Color32::from_rgb(233, 189, 149)));
                }
            }
            if !self.status.is_empty() {
                ui.add_space(8.);
                ui.label(RichText::new(&self.status).font(regular(12.)).color(TEXT));
            }
        });
    }
    fn home(&mut self, ui: &mut egui::Ui, width: f32) {
        Self::heading(ui, "ВАША ИГРА", "Главная", "");
        if widgets::hero(ui, &self.hero, width) { self.page = Page::Versions; }
        self.launch_strip(ui, width);
        ui.add_space(27.);
        Self::section_title(ui, "Библиотека", "Всё, что нужно для игры");
        if width >= 700. {
            let card_width = ((width - 16.) / 3.).max(0.);
            ui.horizontal(|ui| {
                if widgets::card(ui, "Версии игры", "Выбрать Minecraft", Icon::Versions, Color32::from_rgb(56, 71, 59), true, card_width) { self.page = Page::Versions; }
                if widgets::card(ui, "Мои сборки", &format!("Сохранено: {}", self.library.instances.len()), Icon::Box, Color32::from_rgb(77, 51, 43), true, card_width) { self.page = Page::Instances; }
                widgets::card(ui, "Мастерская", "Пока недоступна", Icon::Puzzle, Color32::from_rgb(51, 59, 63), false, card_width);
            });
        } else {
            if widgets::card(ui, "Версии игры", "Выбрать Minecraft", Icon::Versions, Color32::from_rgb(56, 71, 59), true, width) { self.page = Page::Versions; }
            if widgets::card(ui, "Мои сборки", &format!("Сохранено: {}", self.library.instances.len()), Icon::Box, Color32::from_rgb(77, 51, 43), true, width) { self.page = Page::Instances; }
            widgets::card(ui, "Мастерская", "Пока недоступна", Icon::Puzzle, Color32::from_rgb(51, 59, 63), false, width);
        }
        ui.add_space(27.);
        Self::section_title(ui, "Недавние запуски", "История прежнего лаунчера · только просмотр");
        if self.library.recent.is_empty() { Self::row(ui, "Нет недавних запусков", "История новых запусков пока не сохраняется"); }
        for entry in &self.library.recent { Self::row(ui, &entry.label, &entry.detail); }
        ui.add_space(16.);
        ui.label(RichText::new("Для онлайн-серверов с проверкой лицензии нужен вход Microsoft; он ещё не перенесён.").font(regular(11.5)).color(MUTED));
    }
    fn page_content(&mut self, ui: &mut egui::Ui, width: f32) {
        match self.page {
            Page::Home => self.home(ui, width),
            Page::Versions => {
                Self::heading(ui, "ВАША ИГРА", "Версии", "Выберите релизную vanilla-версию Minecraft");
                egui::Frame::none().fill(SURFACE).stroke(Stroke::new(1.0_f32, BORDER)).rounding(4.).inner_margin(20.).show(ui, |ui| {
                    ui.set_min_width((width - 40.).max(0.));
                    ui.label(strong("Версия игры", 16.));
                    ui.label(RichText::new("Релизы от 1.13. Список Mojang можно обновить или ввести номер вручную.").font(regular(12.)).color(MUTED));
                    ui.add_space(8.);
                    ui.add_enabled_ui(self.launch_rx.is_none(), |ui| { ui.add_sized([230., 36.], egui::TextEdit::singleline(&mut self.version).hint_text("1.21.1")); });
                    ui.add_space(8.);
                    if ui.add_enabled(self.launch_rx.is_none(), egui::Button::new("Выбрать и вернуться на главную →")).clicked() { self.selected_instance = None; self.page = Page::Home; }
                });
                ui.add_space(16.);
                if ui.add_enabled(self.catalogue_rx.is_none(), egui::Button::new("Обновить список версий Mojang")).clicked() { self.refresh_catalogue(); }
                if !self.catalogue_status.is_empty() { ui.label(RichText::new(&self.catalogue_status).font(regular(12.)).color(MUTED)); }
                if let Some(catalogue) = &self.catalogue {
                    ui.add_space(8.);
                    egui::ScrollArea::vertical().id_source("release-list").max_height(360.).show(ui, |ui| {
                        for version in &catalogue.releases {
                            let name = if version == &catalogue.latest { format!("{version}  ·  последний релиз") } else { version.clone() };
                            if ui.add_enabled(self.launch_rx.is_none(), egui::SelectableLabel::new(self.version == *version, name)).clicked() {
                                self.version = version.clone(); self.selected_instance = None;
                            }
                        }
                    });
                }
            }
            Page::Instances => {
                Self::heading(ui, "ВАША ИГРА", "Сборки", "Существующие профили · только просмотр");
                if self.library.instances.is_empty() { Self::row(ui, "Сборок пока нет", "Создание и импорт сборок ещё не перенесены"); }
                for i in &self.library.instances {
                    let loader = if i.loader.is_empty() { "Vanilla" } else { &i.loader };
                    Self::row(ui, &i.name, &format!("{}  ·  {}", i.version, loader));
                }
            }
            Page::Worlds => {
                Self::heading(ui, "ВАША ИГРА", "Миры", "Сохранения основной игры, новых игр и сборок · только просмотр");
                if self.library.worlds.is_empty() { Self::row(ui, "Миры не найдены", "Миры появятся здесь после обновления библиотеки"); }
                for world in &self.library.worlds { Self::row(ui, &world.name, &world.location); }
            }
            Page::Accounts => {
                Self::heading(ui, "ЛАУНЧЕР", "Аккаунты", "Выберите сохранённый офлайн-ник или введите новый");
                egui::Frame::none().fill(SURFACE).stroke(Stroke::new(1.0_f32, BORDER)).rounding(4.).inner_margin(18.).show(ui, |ui| {
                    ui.set_min_width((width-36.).max(0.));
                    ui.label(strong("Офлайн-ник", 14.));
                    ui.add_enabled_ui(self.launch_rx.is_none(), |ui| { ui.add_sized([230., 36.], egui::TextEdit::singleline(&mut self.username).hint_text("Player")); });
                    ui.label(RichText::new("Ник используется для запуска и не записывается в старые аккаунты.").font(regular(12.)).color(MUTED));
                });
                ui.add_space(16.);
                ui.label(strong("Сохранённые аккаунты", 16.));
                ui.add_space(8.);
                if self.library.accounts.is_empty() { Self::row(ui, "Нет сохранённых аккаунтов", "Можно ввести офлайн-ник выше"); }
                for account in &self.library.accounts {
                    let active = if !account.id.is_empty() && account.id == self.library.active_id { " · активный в прежнем лаунчере" } else { "" };
                    egui::Frame::none().fill(SURFACE).stroke(Stroke::new(1.0_f32, BORDER)).rounding(4.).inner_margin(14.).show(ui, |ui| {
                        ui.set_min_width((ui.available_width()-28.).max(0.));
                        ui.horizontal(|ui| {
                            ui.vertical(|ui| { ui.label(strong(&account.name, 14.)); ui.label(RichText::new(format!("{}{}", account.kind, active)).font(regular(12.)).color(MUTED)); });
                            ui.with_layout(egui::Layout::right_to_left(egui::Align::Center), |ui| {
                                if account.kind == "offline" {
                                    if ui.add_enabled(self.launch_rx.is_none(), egui::Button::new("Выбрать")).clicked() { self.username = account.name.clone(); }
                                } else { ui.label(RichText::new("Microsoft-вход ещё не перенесён").font(regular(11.)).color(MUTED)); }
                            });
                        });
                    }); ui.add_space(5.);
                }
            }
            Page::Launch => {
                Self::heading(ui, "ЛАУНЧЕР", "Параметры запуска", "Настройки для текущего запуска");
                egui::Frame::none().fill(SURFACE).stroke(Stroke::new(1.0_f32, BORDER)).rounding(4.).inner_margin(20.).show(ui, |ui| {
                    ui.set_min_width((width - 40.).max(0.));
                    ui.add_enabled_ui(self.launch_rx.is_none(), |ui| {
                        ui.label(strong("Оперативная память", 14.));
                        ui.label(RichText::new("Максимальный размер памяти для Minecraft, МБ").font(regular(12.)).color(MUTED));
                        ui.add(egui::DragValue::new(&mut self.memory_mb).clamp_range(512..=65536).speed(128).suffix(" МБ"));
                        ui.add_space(16.);
                        ui.label(strong("Путь к Java", 14.));
                        ui.label(RichText::new("Оставьте пустым для автоматической загрузки Java от Mojang.").font(regular(12.)).color(MUTED));
                        ui.add_sized([ui.available_width().min(480.), 36.], egui::TextEdit::singleline(&mut self.java_path).hint_text("Автоматически"));
                    });
                    ui.add_space(12.);
                    ui.label(RichText::new("При первом запуске берутся RAM и Java из старых настроек. Сохранение создаёт отдельный файл для Rust-версии; старые настройки не изменяются.").font(regular(12.)).color(MUTED));
                    ui.label(RichText::new("Также сохраняются текущие офлайн-ник и номер vanilla-версии.").font(regular(12.)).color(MUTED));
                    if ui.add_enabled(self.launch_rx.is_none(), egui::Button::new("Сохранить настройки")).clicked() { self.save_preferences(); }
                    if !self.settings_status.is_empty() { ui.label(RichText::new(&self.settings_status).font(regular(12.)).color(TEXT)); }
                });
            }
        }
        if !self.library.warnings.is_empty() {
            ui.add_space(22.);
            ui.label(RichText::new("Не всё удалось прочитать").font(bold(13.)).color(Color32::from_rgb(255, 183, 112)));
            for warning in &self.library.warnings { ui.label(text(warning, 12.)); }
        }
        ui.add_space(30.);
    }
}

impl eframe::App for App {
    fn update(&mut self, ctx: &egui::Context, _frame: &mut eframe::Frame) {
        self.poll_launch(ctx);
        self.poll_catalogue(ctx);
        self.sidebar(ctx);
        self.topbar(ctx);
        egui::CentralPanel::default().frame(egui::Frame::none().fill(BG)).show(ctx, |ui| {
            egui::ScrollArea::vertical().id_source("content").auto_shrink([false, false]).show(ui, |ui| {
                let available = ui.available_width();
                let width = (available - 64.).clamp(260., 1150.);
                let side = ((available - width) / 2.).max(0.);
                ui.add_space(26.);
                ui.horizontal(|ui| {
                    ui.add_space(side);
                    ui.vertical(|ui| { ui.set_width(width); self.page_content(ui, width); });
                });
            });
        });
    }
}

fn main() -> eframe::Result<()> {
    let root = match data_dir() { Ok(root) => root, Err(error) => { eprintln!("{error}"); return Ok(()); } };
    if std::env::args().any(|arg| arg == "--check-data") {
        let library = Library::load(&root);
        println!("accounts={} instances={} worlds={} warnings={}", library.accounts.len(), library.instances.len(), library.worlds.len(), library.warnings.len());
        if !library.warnings.is_empty() { std::process::exit(1); }
        return Ok(());
    }
    let options = eframe::NativeOptions { viewport: egui::ViewportBuilder::default().with_inner_size(Vec2::new(1280., 760.)).with_min_inner_size(Vec2::new(680., 480.)), ..Default::default() };
    eframe::run_native("Alternate Launcher — Native Preview", options, Box::new(|cc| Box::new(App::new(cc, root))))
}

#[cfg(test)]
mod ui_tests {
    use super::*;
    #[test]
    fn long_unicode_names_are_shortened_safely() {
        assert_eq!(shorten("Мой мир", 10), "Мой мир");
        assert_eq!(shorten("Длинное название сборки", 8), "Длинное…");
    }
    #[test]
    fn new_game_preserves_launch_parameters() {
        let library = Library::default();
        let req = launch_request(Path::new("/launcher"), &library, None, "1.20.4", " Steve ", 2048, "").unwrap();
        assert_eq!(req.version, "1.20.4"); assert_eq!(req.username, "Steve");
        assert_eq!(req.game_dir, PathBuf::from("/launcher/native-worlds/1.20.4")); assert_eq!(req.memory_mb, 2048);
    }
    #[test]
    fn selected_modded_instance_is_not_launched_as_vanilla() {
        let mut library = Library::default();
        library.instances.push(data::Instance { id: "inst_1".into(), name: "Modded".into(), version: "1.20.4".into(), loader: "fabric".into() });
        assert!(launch_request(Path::new("/launcher"), &library, Some("inst_1"), "1.20.4", "Steve", 2048, "").is_err());
    }
}
