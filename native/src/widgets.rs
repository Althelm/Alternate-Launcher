//! Small native egui primitives used by the launcher shell.
use eframe::egui::{self, pos2, vec2, Align2, Color32, FontFamily, FontId, Painter, Pos2, Rect, Rounding, Sense, Stroke, TextureHandle, Ui, Vec2};

pub const BG: Color32 = Color32::from_rgb(19, 21, 22);
pub const SIDE: Color32 = Color32::from_rgb(24, 26, 27);
pub const SURFACE: Color32 = Color32::from_rgb(33, 35, 37);
pub const BORDER: Color32 = Color32::from_rgb(59, 61, 62);
pub const TEXT: Color32 = Color32::from_rgb(240, 241, 239);
pub const MUTED: Color32 = Color32::from_rgb(166, 170, 170);
pub const ORANGE: Color32 = Color32::from_rgb(238, 62, 12);

pub fn bold(size: f32) -> FontId { FontId::new(size, FontFamily::Name("onest-bold".into())) }
pub fn regular(size: f32) -> FontId { FontId::new(size, FontFamily::Proportional) }
pub fn text(value: &str, size: f32) -> egui::RichText { egui::RichText::new(value).font(regular(size)).color(TEXT) }
pub fn strong(value: &str, size: f32) -> egui::RichText { egui::RichText::new(value).font(bold(size)).color(TEXT) }

#[derive(Clone, Copy)]
pub enum Icon { Home, Versions, Box, World, User, Sliders, Puzzle, Bolt, Friends, Shield, Settings, Clock }

/// Compact line icons, drawn as native geometry rather than font/emoji glyphs.
pub fn icon(p: &Painter, kind: Icon, center: Pos2, color: Color32) {
    let s = Stroke::new(1.35_f32, color);
    let at = |x: f32, y: f32| center + vec2(x, y);
    let line = |a: (f32, f32), b: (f32, f32)| { p.line_segment([at(a.0, a.1), at(b.0, b.1)], s); };
    let box_rect = |x1, y1, x2, y2| Rect::from_min_max(at(x1, y1), at(x2, y2));
    match kind {
        Icon::Home => { line((-7., -1.), (0., -7.)); line((0., -7.), (7., -1.)); line((-5., -2.), (-5., 6.)); line((-5., 6.), (5., 6.)); line((5., 6.), (5., -2.)); line((-1.5, 6.), (-1.5, 2.)); line((-1.5, 2.), (1.5, 2.)); line((1.5, 2.), (1.5, 6.)); }
        Icon::Versions => { p.rect_stroke(box_rect(-6., -6., 6., 6.), 1., s); line((-6., -2.), (6., -2.)); line((-1., -2.), (-1., 6.)); }
        Icon::Box => { line((0., -7.), (6., -4.)); line((6., -4.), (6., 4.)); line((6., 4.), (0., 7.)); line((0., 7.), (-6., 4.)); line((-6., 4.), (-6., -4.)); line((-6., -4.), (0., -7.)); line((-6., -4.), (0., -1.)); line((6., -4.), (0., -1.)); line((0., -1.), (0., 7.)); }
        Icon::World => { p.circle_stroke(center, 6.3, s); line((-6., 0.), (6., 0.)); p.add(egui::Shape::line(vec![at(0., -6.), at(-2.5, -3.), at(-3., 0.), at(-2.5, 3.), at(0., 6.)], s)); p.add(egui::Shape::line(vec![at(0., -6.), at(2.5, -3.), at(3., 0.), at(2.5, 3.), at(0., 6.)], s)); }
        Icon::User => { p.circle_stroke(at(0., -3.), 3., s); p.add(egui::Shape::line(vec![at(-6., 7.), at(-5., 3.), at(-2., 1.), at(2., 1.), at(5., 3.), at(6., 7.)], s)); }
        Icon::Sliders => { for x in [-5., 0., 5.] { line((x, -7.), (x, 7.)); } p.circle_filled(at(-5., -2.), 2., SURFACE); p.circle_stroke(at(-5., -2.), 2., s); p.circle_filled(at(0., 3.), 2., SURFACE); p.circle_stroke(at(0., 3.), 2., s); p.circle_filled(at(5., -3.), 2., SURFACE); p.circle_stroke(at(5., -3.), 2., s); }
        Icon::Puzzle => { p.rect_stroke(box_rect(-6., -6., 6., 6.), 2., s); p.circle_stroke(at(0., -6.), 2., s); p.circle_stroke(at(6., 1.), 2., s); }
        Icon::Bolt => { p.add(egui::Shape::line(vec![at(1., -7.), at(-5., 1.), at(-1., 1.), at(-2., 7.), at(5., -2.), at(1., -2.), at(1., -7.)], s)); }
        Icon::Friends => { p.circle_stroke(at(-2., -3.), 2.5, s); p.circle_stroke(at(4., -2.), 2., s); p.add(egui::Shape::line(vec![at(-7., 6.), at(-6., 3.), at(-3., 1.), at(0., 1.), at(3., 3.), at(4., 6.)], s)); line((5., 2.), (7., 4.)); }
        Icon::Shield => { p.add(egui::Shape::line(vec![at(0., -7.), at(6., -4.), at(5., 2.), at(0., 7.), at(-5., 2.), at(-6., -4.), at(0., -7.)], s)); }
        Icon::Settings => { p.circle_stroke(center, 6., s); p.circle_stroke(center, 2.2, s); for (x,y) in [(0.,-8.),(0.,8.),(-8.,0.),(8.,0.)] { p.circle_filled(at(x,y), 1., color); } }
        Icon::Clock => { p.circle_stroke(center, 6., s); line((0., -4.), (0., 0.)); line((0., 0.), (3., 2.)); }
    }
}

pub fn nav(ui: &mut Ui, label: &str, glyph: Icon, active: bool, enabled: bool) -> bool {
    let width = ui.available_width();
    let fill = if active { Color32::from_rgb(52, 37, 33) } else { SIDE };
    let button = egui::Button::new("").fill(fill).stroke(if active { Stroke::new(1.0_f32, Color32::from_rgb(107, 62, 45)) } else { Stroke::NONE }).rounding(4.);
    let response = ui.add_enabled(enabled, button.min_size(vec2(width, 34.))).on_disabled_hover_text("Эта функция ещё не перенесена в Rust-версию");
    response.widget_info(|| egui::WidgetInfo::labeled(egui::WidgetType::Button, label));
    let rect = response.rect;
    if response.hovered() && !active { ui.painter().rect_filled(rect, 4., Color32::from_rgb(35, 37, 38)); }
    if active { ui.painter().rect_filled(Rect::from_min_size(rect.min, vec2(3., rect.height())), Rounding::same(1.), ORANGE); }
    if response.has_focus() { ui.painter().rect_stroke(rect.shrink(1.), 4., Stroke::new(1.5_f32, Color32::from_rgb(255, 148, 104))); }
    let color = if !enabled { Color32::from_rgb(112, 115, 115) } else if active { Color32::from_rgb(255, 177, 143) } else { MUTED };
    icon(ui.painter(), glyph, pos2(rect.left()+16., rect.center().y), color);
    ui.painter().text(pos2(rect.left()+32., rect.center().y), Align2::LEFT_CENTER, label,
        if active { bold(12.5) } else { regular(12.5) }, if enabled { TEXT } else { color });
    response.clicked()
}

pub fn card(ui: &mut Ui, title: &str, subtitle: &str, glyph: Icon, accent: Color32, enabled: bool, width: f32) -> bool {
    let button = egui::Button::new("").fill(SURFACE).stroke(Stroke::new(1.0_f32, BORDER)).rounding(4.);
    let response = ui.add_enabled(enabled, button.min_size(vec2(width, 66.))).on_disabled_hover_text("Ещё не перенесено");
    response.widget_info(|| egui::WidgetInfo::labeled(egui::WidgetType::Button, title));
    let r = response.rect;
    if response.hovered() && enabled { ui.painter().rect_stroke(r, 4., Stroke::new(1.0_f32, Color32::from_rgb(126, 131, 129))); }
    if response.has_focus() { ui.painter().rect_stroke(r.shrink(1.), 4., Stroke::new(1.5_f32, ORANGE)); }
    let icon_rect = Rect::from_center_size(pos2(r.left()+31., r.center().y), vec2(38.,38.));
    ui.painter().rect_filled(icon_rect, 4., accent);
    ui.painter().rect_stroke(icon_rect, 4., Stroke::new(1.0_f32, Color32::from_white_alpha(30)));
    icon(ui.painter(), glyph, icon_rect.center(), if enabled { TEXT } else { MUTED });
    ui.painter().text(pos2(r.left()+59., r.center().y-8.), Align2::LEFT_CENTER, title, bold(13.), if enabled { TEXT } else { MUTED });
    ui.painter().text(pos2(r.left()+59., r.center().y+11.), Align2::LEFT_CENTER, subtitle, regular(11.5), MUTED);
    ui.painter().text(pos2(r.right()-16., r.center().y), Align2::CENTER_CENTER, "→", regular(17.), MUTED);
    response.clicked()
}

fn gradient(p: &Painter, rect: Rect, colors: [Color32; 4]) {
    let mut mesh = egui::Mesh::default();
    mesh.colored_vertex(rect.left_top(), colors[0]); mesh.colored_vertex(rect.right_top(), colors[1]);
    mesh.colored_vertex(rect.right_bottom(), colors[2]); mesh.colored_vertex(rect.left_bottom(), colors[3]);
    mesh.add_triangle(0, 1, 2); mesh.add_triangle(0, 2, 3); p.add(egui::Shape::mesh(mesh));
}

/// Cover-crop the supplied Minecraft scene, matching the original dashboard.
pub fn hero(ui: &mut Ui, texture: &TextureHandle, width: f32) -> bool {
    let height = if width < 580. { 240. } else { 286. };
    let (rect, _) = ui.allocate_exact_size(vec2(width, height), Sense::hover());
    let size = texture.size_vec2();
    let scale = (rect.width()/size.x).max(rect.height()/size.y);
    let uv_size = vec2(rect.width()/(size.x*scale), rect.height()/(size.y*scale));
    let uv_x = (1. - uv_size.x) / 2.;
    let uv_y = ((1. - uv_size.y) * 0.54).clamp(0., 1. - uv_size.y);
    let uv = Rect::from_min_size(pos2(uv_x, uv_y), uv_size);
    let p = ui.painter();
    p.image(texture.id(), rect, uv, Color32::WHITE);
    gradient(p, rect, [Color32::from_black_alpha(222), Color32::from_black_alpha(35), Color32::from_black_alpha(55), Color32::from_black_alpha(222)]);
    gradient(p, rect, [Color32::TRANSPARENT, Color32::TRANSPARENT, Color32::from_black_alpha(115), Color32::from_black_alpha(115)]);
    p.rect_stroke(rect, 4., Stroke::new(1.0_f32, BORDER));
    let x = rect.left()+38.;
    p.text(pos2(x, rect.top()+68.), Align2::LEFT_TOP, "MINECRAFT  /  JAVA EDITION", bold(10.5), Color32::from_rgb(255, 159, 122));
    p.text(pos2(x, rect.top()+93.), Align2::LEFT_TOP, "Minecraft", bold(if width < 580. { 34. } else { 43. }), TEXT);
    p.text(pos2(x, rect.top()+151.), Align2::LEFT_TOP, "Играйте в обычную версию или\nзапускайте свои сборки.", regular(13.), TEXT);
    p.text(pos2(x, rect.bottom()-25.), Align2::LEFT_CENTER, "МИРЫ  ·  МОДЫ  ·  СБОРКИ", bold(10.), TEXT);
    if width > 500. { p.text(pos2(rect.right()-25., rect.bottom()-25.), Align2::RIGHT_CENTER, "ALTERNATE LAUNCHER", bold(9.), TEXT); }
    let link = Rect::from_min_size(pos2(x-5., rect.top()+195.), vec2(110., 28.));
    let response = ui.put(link, egui::Button::new(egui::RichText::new("Все версии   →").font(bold(11.5)).color(TEXT)).frame(false));
    if response.has_focus() { ui.painter().rect_stroke(link, 2., Stroke::new(1.5_f32, ORANGE)); }
    response.clicked()
}
