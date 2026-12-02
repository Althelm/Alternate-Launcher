#![cfg_attr(target_os = "windows", windows_subsystem = "windows")]
mod data;

use data::{data_dir, Library};
use eframe::egui::{self, Color32, FontData, FontDefinitions, FontFamily, RichText, Vec2};
use std::path::PathBuf;

const ORANGE: Color32 = Color32::from_rgb(255, 83, 37);
const MUTED: Color32 = Color32::from_rgb(167, 170, 179);

#[derive(Clone, Copy, PartialEq)]
enum Page { Home, Instances, Worlds, Accounts }

struct App { root: PathBuf, library: Library, page: Page }
impl App {
    fn new(cc: &eframe::CreationContext<'_>, root: PathBuf) -> Self {
        let mut fonts = FontDefinitions::default();
        fonts.font_data.insert("dejavu".into(), FontData::from_static(include_bytes!("../assets/DejaVuSans.ttf")));
        fonts.families.get_mut(&FontFamily::Proportional).unwrap().insert(0, "dejavu".into());
        cc.egui_ctx.set_fonts(fonts);
        let mut visuals = egui::Visuals::dark();
        visuals.window_fill = Color32::from_rgb(18, 19, 23);
        visuals.panel_fill = Color32::from_rgb(18, 19, 23);
        visuals.override_text_color = Some(Color32::from_rgb(237, 238, 241));
        visuals.selection.bg_fill = ORANGE;
        cc.egui_ctx.set_visuals(visuals);
        let library = Library::load(&root);
        Self { root, library, page: Page::Home }
    }
    fn heading(ui: &mut egui::Ui, title: &str, detail: &str) {
        ui.add_space(8.0);
        ui.label(RichText::new(title).size(28.0).strong());
        ui.add_space(3.0);
        ui.label(RichText::new(detail).color(MUTED).size(14.0));
        ui.add_space(20.0);
    }
    fn row(ui: &mut egui::Ui, title: &str, subtitle: &str) {
        egui::Frame::none().fill(Color32::from_rgb(35, 37, 43)).rounding(8.0).inner_margin(14.0).show(ui, |ui| {
            ui.set_min_width((ui.available_width() - 28.0).max(0.0));
            ui.label(RichText::new(title).size(16.0).strong());
            ui.add_space(3.0);
            ui.label(RichText::new(subtitle).color(MUTED).size(13.0));
        });
        ui.add_space(7.0);
    }
}
impl eframe::App for App {
    fn update(&mut self, ctx: &egui::Context, _frame: &mut eframe::Frame) {
        egui::SidePanel::left("navigation").resizable(false).exact_width(190.0).frame(
            egui::Frame::none().fill(Color32::from_rgb(24, 25, 30)).inner_margin(16.0)
        ).show(ctx, |ui| {
            ui.add_space(8.0);
            ui.label(RichText::new("ALTERNATE").strong().size(19.0));
            ui.label(RichText::new("LAUNCHER").color(ORANGE).size(12.0).strong());
            ui.add_space(32.0);
            for (page, label) in [(Page::Home, "Главная"), (Page::Instances, "Сборки"), (Page::Worlds, "Миры"), (Page::Accounts, "Аккаунты")] {
                if ui.add_sized([158.0, 38.0], egui::SelectableLabel::new(self.page == page, label)).clicked() { self.page = page; }
                ui.add_space(4.0);
            }
            ui.add_space(20.0);
            if ui.button("Обновить данные").clicked() { self.library = Library::load(&self.root); }
            ui.with_layout(egui::Layout::bottom_up(egui::Align::LEFT), |ui| {
                ui.label(RichText::new("NATIVE • РАННЯЯ ВЕРСИЯ").color(MUTED).size(10.0));
            });
        });
        egui::CentralPanel::default().frame(egui::Frame::none().fill(Color32::from_rgb(18, 19, 23)).inner_margin(26.0)).show(ctx, |ui| {
            egui::ScrollArea::vertical().show(ui, |ui| {
                match self.page {
                    Page::Home => {
                        Self::heading(ui, "Главная", "Ваша библиотека Minecraft");
                        egui::Frame::none().fill(Color32::from_rgb(40, 34, 33)).rounding(10.0).inner_margin(20.0).show(ui, |ui| {
                            ui.set_min_width((ui.available_width() - 40.0).max(0.0));
                            ui.label(RichText::new("Нативный лаунчер в разработке").size(20.0).strong());
                            ui.add_space(8.0);
                            ui.label("Эта версия только читает данные старого лаунчера. Запуск игры, вход и установка пока не перенесены.");
                        });
                        ui.add_space(24.0);
                        ui.label(RichText::new("Библиотека").size(19.0).strong());
                        ui.add_space(12.0);
                        Self::row(ui, "Сборки", &format!("{} в библиотеке", self.library.instances.len()));
                        Self::row(ui, "Миры", &format!("{} найдено", self.library.worlds.len()));
                        Self::row(ui, "Аккаунты", &format!("{} сохранено", self.library.accounts.len()));
                        ui.add_space(12.0);
                        ui.label(RichText::new(format!("Папка данных: {}", self.root.display())).color(MUTED).size(12.0));
                    }
                    Page::Instances => {
                        Self::heading(ui, "Сборки", "Существующие профили • только просмотр");
                        if self.library.instances.is_empty() { ui.label("Сборки не найдены."); }
                        for i in &self.library.instances {
                            let loader = if i.loader.is_empty() { "Vanilla" } else { &i.loader };
                            Self::row(ui, &i.name, &format!("{}  ·  {}", i.version, loader));
                        }
                    }
                    Page::Worlds => {
                        Self::heading(ui, "Миры", "Сохранения основной игры и сборок • только просмотр");
                        if self.library.worlds.is_empty() { ui.label("Миры не найдены."); }
                        for world in &self.library.worlds { Self::row(ui, &world.name, &world.location); }
                    }
                    Page::Accounts => {
                        Self::heading(ui, "Аккаунты", "Сохранённые профили • только просмотр");
                        if self.library.accounts.is_empty() { ui.label("Аккаунты не найдены."); }
                        for account in &self.library.accounts {
                            let active = if !account.id.is_empty() && account.id == self.library.active_id { "  ·  активный" } else { "" };
                            Self::row(ui, &account.name, &format!("{}{}", account.kind, active));
                        }
                    }
                }
                if !self.library.warnings.is_empty() {
                    ui.add_space(24.0);
                    ui.label(RichText::new("Не всё удалось прочитать").color(Color32::from_rgb(255, 183, 112)).strong());
                    for warning in &self.library.warnings { ui.label(warning); }
                }
            });
        });
    }
}
fn main() -> eframe::Result<()> {
    let root = match data_dir() {
        Ok(root) => root,
        Err(error) => { eprintln!("{error}"); return Ok(()); }
    };
    if std::env::args().any(|arg| arg == "--check-data") {
        let library = Library::load(&root);
        println!("accounts={} instances={} worlds={} warnings={}", library.accounts.len(), library.instances.len(), library.worlds.len(), library.warnings.len());
        if !library.warnings.is_empty() { std::process::exit(1); }
        return Ok(());
    }
    let options = eframe::NativeOptions { viewport: egui::ViewportBuilder::default().with_inner_size(Vec2::new(1024.0, 700.0)).with_min_inner_size(Vec2::new(680.0, 480.0)), ..Default::default() };
    eframe::run_native("Alternate Launcher — Native Preview", options, Box::new(|cc| Box::new(App::new(cc, root))))
}
