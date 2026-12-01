#!/usr/bin/env python3
"""Массовая замена эмодзи в public/ на SVG-иконки (ic()) / статус-точки."""
import re, pathlib, sys

ROOT = pathlib.Path('public')

EMOJI = {
    '🌍': 'globe', '🌐': 'server', '📦': 'package', '🧩': 'puzzle', '🎨': 'palette',
    '💡': 'bulb', '📂': 'folder', '📁': 'folder', '🏪': 'store', '🔑': 'key',
    '🎮': 'gamepad', '☕': 'terminal', '♻️': 'refresh', '♻': 'refresh', '🧵': 'layers',
    '🧶': 'grid', '🧍': 'user', '📜': 'book', '🧬': 'grid', '⌨': 'terminal',
    '🖥': 'monitor', '🗑️': 'trash', '🗑': 'trash', '🖼': 'image', '↻': 'refresh',
    '⭐': 'star', '📋': 'clipboard', '🔍': 'search', '📄': 'file', '🛠': 'settings',
    '⚙️': 'settings', '⚙': 'settings', '👤': 'user', '👥': 'users', '💬': 'message',
    '🧪': 'flask', 'ℹ️': 'info', '◉': 'shield', '▶': 'play', '⚡': 'zap',
}
# эмодзи, заменяемые не на ic(), а на другие конструкции
SPECIAL_EMOJI = {'🟢', '⚪', '🟩', '🟧', '➤', '✕', '☰', '🗑'}

def ico(name, size=None):
    return f"ic('{name}')" + (f", {size}" if size else '')

VIEWS = ['home', 'versions', 'workshop', 'friends', 'quickplay', 'instances',
         'accounts', 'settings', 'launchcfg']

# ---------- точные замены (подстроки должны найтись) ----------
SPECIALS = {
 'public/js/views/home.js': [
   ('<h1>ALTERNATE <span>LAUNCHER</span></h1>',
    '<h1 class="sr-only">Alternate Launcher</h1>\n      <img class="hero-logo" src="/assets/logo.svg" alt="Alternate Launcher" width="430">'),
   ('<button class="btn-play" id="play-btn">Играть</button>',
    '<button class="btn-play" id="play-btn">${ic(\'play\', 20)} Играть</button>'),
   (""">🌍 Основная папка</option>""", """>Основная папка</option>"""),
   ("""'selected' : ''}>📦 ${esc(i.name)}""", """'selected' : ''}>${esc(i.name)}"""),
   ('banner">☕ ', 'banner">${ic(\'terminal\')} '),
   ('banner info">📦 ', 'banner info">${ic(\'package\')} '),
   ('banner info">👤 ', 'banner info">${ic(\'user\')} '),
   ('<h3>⚡ Быстрая игра</h3>', '<h3>${ic(\'zap\')} Быстрая игра</h3>'),
   ("h.type === 'world' ? '🌍' : h.type === 'server' ? '🌐' : '📦'",
    "h.type === 'world' ? ic('globe') : h.type === 'server' ? ic('server') : ic('package')"),
   ("esc(JSON.stringify(h.launch || {}))}'>▶</button>",
    "esc(JSON.stringify(h.launch || {}))}'>${ic('play')}</button>"),
   ('<div class="e-ico">⚡</div>', '<div class="e-ico">${ic(\'zap\', 36)}</div>'),
   ('<h3>🛠 Быстрый доступ</h3>', '<h3>${ic(\'grid\')} Быстрый доступ</h3>'),
   ('<div class="ico">🏪</div>', '<div class="ico">${ic(\'store\')}</div>'),
   ('<div class="ico">⚙️</div>', '<div class="ico">${ic(\'settings\')}</div>'),
   ('<div class="ico">👤</div>', '<div class="ico">${ic(\'user\')}</div>'),
 ],
 'public/js/views/versions.js': [
   ('id="v-refresh">↻ Обновить список</button>', 'id="v-refresh">${ic(\'refresh\')} Обновить список</button>'),
   ("t === 'release' ? '🟢' : t === 'snapshot' ? '🧪' : '📜'",
    "t === 'release' ? ic('check') : t === 'snapshot' ? ic('flask') : ic('book')"),
   ("data-act='play'>▶ Играть</button>", "data-act='play'>${ic('play')} Играть</button>"),
   ('data-act=\'loader\' title="Fabric/Quilt">🧩</button>', 'data-act=\'loader\' title="Fabric/Quilt">${ic(\'puzzle\')}</button>'),
   ('data-act=\'del\' title="Удалить">🗑</button>', 'data-act=\'del\' title="Удалить">${ic(\'trash\')}</button>'),
   ('<h3>🧵 Fabric</h3>', '<h3>${ic(\'layers\')} Fabric</h3>'),
   ('<h3>🧶 Quilt</h3>', '<h3>${ic(\'grid\')} Quilt</h3>'),
 ],
 'public/js/views/workshop.js': [
   ("icon: '🧩'", "icon: 'puzzle'"), ("icon: '🎨'", "icon: 'palette'"),
   ("icon: '📂'", "icon: 'folder'"), ("icon: '💡'", "icon: 'bulb'"),
   ("icon: '📦'", "icon: 'package'"),
   ('data-tab="modrinth">🟩 Modrinth</button>', 'data-tab="modrinth"><span class="dot mr"></span>Modrinth</button>'),
   ('data-tab="curseforge">🟧 CurseForge</button>', 'data-tab="curseforge"><span class="dot cf"></span>CurseForge</button>'),
   ('data-tab="installed">📁 Установлено</button>', 'data-tab="installed">${ic(\'folder\')} Установлено</button>'),
   ('data-tab="zip">📦 Установить из ZIP</button>', 'data-tab="zip">${ic(\'package\')} Установить из ZIP</button>'),
   (""":''}>🌍 Основная папка</option>""", """:''}>Основная папка</option>"""),
   ('>🌍 Основная папка</option>', '>Основная папка</option>'),
   ("'selected' : ''}>📦 Сборка:", "'selected' : ''}>Сборка:"),
   (""">📦 Сборка: ${esc(i.name)}""", """>Сборка: ${esc(i.name)}"""),
   ('banner">🔑 ', 'banner">${ic(\'key\')} '),
   ('width:44px">🧩</div>', 'width:44px">${ic(\'puzzle\')}</div>'),
   ('<div class="e-ico">🔍</div>', '<div class="e-ico">${ic(\'search\', 36)}</div>'),
   ('<div class="e-ico">📁</div>', '<div class="e-ico">${ic(\'folder\', 36)}</div>'),
   ("shown.endsWith('.jar') ? '🧩' : '📦'", "shown.endsWith('.jar') ? ic('puzzle') : ic('package')"),
   ('data-act=\'del\'>🗑</button>', 'data-act=\'del\'>${ic(\'trash\')}</button>'),
   ('<h3>📦 Установка сборки из ZIP</h3>', '<h3>${ic(\'package\')} Установка сборки из ZIP</h3>'),
   ('<h3>ℹ️ Что поддерживается</h3>', '<h3>${ic(\'info\')} Что поддерживается</h3>'),
   ('>${t.icon} ${t.label}</option>', '>${t.label}</option>'),
   ('<div class="ico">🌍</div>', '<div class="ico">${ic(\'globe\')}</div>'),
 ],
 'public/js/views/quickplay.js': [
   ('<h3>🌍 Миры (', '<h3>${ic(\'globe\')} Миры ('),
   ('<h3>🌐 Серверы (', '<h3>${ic(\'server\')} Серверы ('),
   ('<div class="e-ico">🌍</div>', '<div class="e-ico">${ic(\'globe\', 36)}</div>'),
   ('<div class="e-ico">🌐</div>', '<div class="e-ico">${ic(\'server\', 36)}</div>'),
   ("s.source === 'servers.dat' ? '📋' : '⭐'", "s.source === 'servers.dat' ? ic('clipboard') : ic('star')"),
   ('data-del="${esc(s.id)}">🗑</button>', 'data-del="${esc(s.id)}">${ic(\'trash\')}</button>'),
   ("esc(JSON.stringify(h.launch || {}))}'>▶ Ещё раз</button>",
    "esc(JSON.stringify(h.launch || {}))}'>${ic('play')} Ещё раз</button>"),
   ("h.type === 'world' ? '🌍' : h.type === 'server' ? '🌐' : '📦'",
    "h.type === 'world' ? ic('globe') : h.type === 'server' ? ic('server') : ic('package')"),
 ],
 'public/js/views/instances.js': [
   ('id="i-import">📦 Из ZIP</button>', 'id="i-import">${ic(\'package\')} Из ZIP</button>'),
   ('<div class="e-ico">📦</div>', '<div class="e-ico">${ic(\'package\', 36)}</div>'),
   ("onerror=\"this.remove()\">` : '📦'}", "onerror=\"this.remove()\">` : ic('package')}"),
   ('<span class="badge">🧩 ${i.mods}</span>', '<span class="badge">${ic(\'puzzle\', 13)} ${i.mods}</span>'),
   ('<span class="badge">🌍 ${i.worlds}</span>', '<span class="badge">${ic(\'globe\', 13)} ${i.worlds}</span>'),
   ("data-act='play'>▶ Играть</button>", "data-act='play'>${ic('play')} Играть</button>"),
   ("data-act='edit'>⚙</button>", "data-act='edit'>${ic('settings')}</button>"),
   ("data-act='del'>🗑</button>", "data-act='del'>${ic('trash')}</button>"),
   ('<option value="mods">🧩 mods</option>', '<option value="mods">mods</option>'),
   ('<option value="resourcepacks">🎨 resourcepacks</option>', '<option value="resourcepacks">resourcepacks</option>'),
   ('<option value="shaderpacks">💡 shaderpacks</option>', '<option value="shaderpacks">shaderpacks</option>'),
   ('<option value="config">⚙️ config</option>', '<option value="config">config</option>'),
   ('<option value="saves">🌍 saves</option>', '<option value="saves">saves</option>'),
   ("e.type === 'dir' ? '📁' : e.name.endsWith('.jar') ? '🧩' : '📄'",
    "e.type === 'dir' ? ic('folder') : e.name.endsWith('.jar') ? ic('puzzle') : ic('file')"),
   ('data-del="${esc(e.path)}">🗑</button>', 'data-del="${esc(e.path)}">${ic(\'trash\')}</button>'),
 ],
 'public/js/views/launchcfg.js': [
   ('data-t="presets">🧬 Пресеты</button>', 'data-t="presets">${ic(\'grid\')} Пресеты</button>'),
   ('data-t="args">⌨ Аргументы</button>', 'data-t="args">${ic(\'terminal\')} Аргументы</button>'),
   ('data-t="cmd">🖥 Команда запуска</button>', 'data-t="cmd">${ic(\'monitor\')} Команда запуска</button>'),
   ("p.id === activeId ? '⚡' : '🧬'", "p.id === activeId ? ic('zap') : ic('grid')"),
   ("data-act='edit'>⚙</button>", "data-act='edit'>${ic('settings')}</button>"),
   ("data-act='del'>🗑</button>", "data-act='del'>${ic('trash')}</button>"),
   ('id="c-run">▶ Запустить с этими параметрами</button>',
    'id="c-run">${ic(\'play\')} Запустить с этими параметрами</button>'),
 ],
 'public/js/views/settings.js': [
   ('<h3>☕ Java</h3>', '<h3>${ic(\'terminal\')} Java</h3>'),
   ('<h3 class="mt">💾 Память (JVM)</h3>', '<h3 class="mt">${ic(\'drive\')} Память (JVM)</h3>'),
   ('<h3>🎮 Игра</h3>', '<h3>${ic(\'gamepad\')} Игра</h3>'),
   ('<h3 class="mt">♻️ Сборщик мусора</h3>', '<h3 class="mt">${ic(\'refresh\')} Сборщик мусора</h3>'),
   ('<h3>🔑 API и доступ</h3>', '<h3>${ic(\'key\')} API и доступ</h3>'),
   ('<h3>🎨 Внешний вид</h3>', '<h3>${ic(\'palette\')} Внешний вид</h3>'),
   ('<h3 class="mt">💾 Хранилище</h3>', '<h3 class="mt">${ic(\'drive\')} Хранилище</h3>'),
 ],
 'public/js/views/accounts.js': [
   ('id="a-ms">◉ Войти через Microsoft</button>', 'id="a-ms">${ic(\'shield\')} Войти через Microsoft</button>'),
   ('<div class="e-ico">👤</div>', '<div class="e-ico">${ic(\'user\', 36)}</div>'),
   ('data-act="skin">🖼 Скин<input', 'data-act="skin">${ic(\'image\')} Скин<input'),
   ('data-act="refresh">↻ Токен</button>', 'data-act="refresh">${ic(\'refresh\')} Токен</button>'),
   ("btn.textContent = '↻ Токен';", "btn.innerHTML = `${ic('refresh')} Токен`;"),
   ('''<img src="/api/skins/${encodeURIComponent(a.uuid)}?t=${a.lastUsed || 0}" alt=""
               onerror="this.replaceWith(Object.assign(document.createElement('div'),{textContent:'🧍',style:'font-size:44px'}))">''',
    '''<div class="ph-ico">${ic('user', 44)}</div>
          <img src="/api/skins/${encodeURIComponent(a.uuid)}?t=${a.lastUsed || 0}" alt="" onerror="this.remove()">'''),
 ],
 'public/js/views/friends.js': [
   ('id="f-refresh">↻ Обновить</button>', 'id="f-refresh">${ic(\'refresh\')} Обновить</button>'),
   ('<h3>🔑 Ваш код друга</h3>', '<h3>${ic(\'key\')} Ваш код друга</h3>'),
   ('<h3>🌐 Сейчас в сети</h3>', '<h3>${ic(\'wifi\')} Сейчас в сети</h3>'),
   ('<h3 style="margin-bottom:10px">👥 Список друзей</h3>',
    '<h3 style="margin-bottom:10px">${ic(\'users\')} Список друзей</h3>'),
   ('<div style="font-size:36px">💬</div>', '<div>${ic(\'message\', 36)}</div>'),
   ('<div class="ico">🟢</div>', '<div class="ico"><span class="dot on"></span></div>'),
   ("<div class=\"ico\">${f.online ? '🟢' : '⚪'}</div>",
    "<div class=\"ico\"><span class=\"dot ${f.online ? 'on' : 'off'}\"></span></div>"),
   ('<div class="e-ico">👥</div>', '<div class="e-ico">${ic(\'users\', 36)}</div>'),
   ("${online ? '🟢' : '⚪'}", "${online ? '<span class=\"dot on\"></span>' : '<span class=\"dot off\"></span>'}"),
   ('title="Пригласить в свой мир">🌍 В мир</button>',
    'title="Пригласить в свой мир">${ic(\'globe\')} В мир</button>'),
   ('title="Удалить из друзей">🗑</button>', 'title="Удалить из друзей">${ic(\'trash\')}</button>'),
   ('id="c-send" ${online ? \'\' : \'disabled\'}>➤</button>',
    'id="c-send" ${online ? \'\' : \'disabled\'} title="Отправить">${ic(\'send\')}</button>'),
   ('<b>🌍 Приглашение в мир</b>', '<b>${ic(\'globe\')} Приглашение в мир</b>'),
   ("text: `🌍 Приглашение: ${worldName || 'мир'} ${host}:${port}`",
    "text: `Приглашение: ${worldName || 'мир'} ${host}:${port}`"),
 ],
 'public/js/ui.js': [
   ('<button class="t-close" title="Закрыть">✕</button>',
    '<button class="t-close" title="Закрыть">${ic(\'x\', 16)}</button>'),
 ],
 'public/js/play.js': [
   ('<span class="badge installed" data-status>▶ Запущено</span>',
    '<span class="badge installed" data-status>${ic(\'play\', 12)} Запущено</span>'),
   ("statusEl.textContent = '⏹ Останавливается…';",
    "statusEl.innerHTML = `${ic('clock')} Останавливается…`;"),
   ("statusEl.textContent = msg.code === 0 ? '✔ Игра завершена (0)' : `✖ Выход с кодом ${msg.code}`;",
    "statusEl.innerHTML = msg.code === 0 ? `${ic('check')} Игра завершена (0)` : `${ic('x')} Выход с кодом ${msg.code}`;"),
   ("statusEl.textContent = j.exitCode === 0 ? '✔ Игра завершена (0)' : `✖ Выход с кодом ${j.exitCode}`;",
    "statusEl.innerHTML = j.exitCode === 0 ? `${ic('check')} Игра завершена (0)` : `${ic('x')} Выход с кодом ${j.exitCode}`;"),
 ],
}

IMPORT_LINE = {
  'views': "import { ic } from '../icons.js';",
  'root': "import { ic } from './icons.js';",
}

def ensure_import(path: pathlib.Path, text: str) -> str:
    if re.search(r"import \{[^}]*\bic\b[^}]*\} from '[./]+icons\.js';", text):
        return text
    imp = IMPORT_LINE['views'] if '/views/' in str(path) else IMPORT_LINE['root']
    lines = text.split('\n')
    # вставить после последнего import-а в начале файла
    last = -1
    for i, l in enumerate(lines[:30]):
        if l.startswith('import '): last = i
    if last >= 0:
        lines.insert(last + 1, imp)
    else:
        lines.insert(0, imp)
    return '\n'.join(lines)

report = []
for rel, pairs in SPECIALS.items():
    p = ROOT.parent / rel
    text = p.read_text(encoding='utf8')
    orig = text
    for old, new in pairs:
        n = text.count(old)
        if n == 0:
            report.append(f'NOT FOUND [{rel}]: {old[:70]!r}')
        else:
            text = text.replace(old, new)
    if text != orig:
        text = ensure_import(p, text)
        p.write_text(text, encoding='utf8')
        print(f'✓ {rel}')

# ---------- универсальные правила для остатков ----------
GENERIC = [
    (re.compile(r'<div class="e-ico">([\U0001F000-\U0001FAFF☀-➿⌘-⛿⬀-⯿■-◾]+)</div>'),
     lambda m: f'<div class="e-ico">{ico(EMOJI.get(m.group(1), "box"), 36)}</div>'),
    (re.compile(r'<div class="ico">([\U0001F000-\U0001FAFF☀-➿⌘-⛿⬀-⯿■-◾]+)</div>'),
     lambda m: f'<div class="ico">{ico(EMOJI.get(m.group(1), "box"))}</div>'),
    # options: просто убрать эмодзи
    (re.compile(r'>([\U0001F000-\U0001FAFF☀-➿⬀-⯿■-◾])([^<]*)</option>'),
     lambda m: f'>{m.group(2)}</option>'),
    # <h3>ЭМОДЗИ ...
    (re.compile(r'(<h3[^>]*>)([\U0001F000-\U0001FAFF☀-➿⌘-⛿⬀-⯿■-◾]) '),
     lambda m: f'{m.group(1)}{ico(EMOJI.get(m.group(2), "box"))} '),
    # <b>ЭМОДЗИ ...
    (re.compile(r'(<b>)([\U0001F000-\U0001FAFF☀-➿⌘-⛿⬀-⯿■-◾]) '),
     lambda m: f'{m.group(1)}{ico(EMOJI.get(m.group(2), "box"))} '),
    # >ЭМОДЗИ текст</button>
    (re.compile(r'>([\U0001F000-\U0001FAFF☀-➿⌘-⛿⬀-⯿■-◾]) ([^<]*)</button>'),
     lambda m: f'>{ico(EMOJI.get(m.group(1), "box"))} {m.group(2)}</button>'),
    # >ЭМОДЗИ</button>
    (re.compile(r'>([\U0001F000-\U0001FAFF☀-➿⌘-⛿⬀-⯿■-◾])</button>'),
     lambda m: f'>{ico(EMOJI.get(m.group(1), "box"))}</button>'),
    # бейджи <span class="badge">ЭМОДЗИ ...
    (re.compile(r'(<span class="badge[^"]*">)([\U0001F000-\U0001FAFF☀-➿⌘-⛿⬀-⯿■-◾]) '),
     lambda m: f'{m.group(1)}{ico(EMOJI.get(m.group(2), "box"), 13)} '),
    # тернарники 'ЭМОДЗИ' → ic(...)
    (re.compile(r"'([\U0001F000-\U0001FAFF☀-➿⌘-⛿⬀-⯿■-◾])'"),
     lambda m: ico(EMOJI.get(m.group(1), 'box')) if m.group(1) in EMOJI else m.group(0)),
    # бэктик-строки `ЭМОДЗИ`
    (re.compile(r"`([\U0001F000-\U0001FAFF☀-➿⌘-⛿⬀-⯿■-◾])`"),
     lambda m: ico(EMOJI.get(m.group(1), 'box')) if m.group(1) in EMOJI else m.group(0)),
]

files = sorted(ROOT.rglob('*.js')) + [ROOT / 'index.html']
for p in files:
    if p.name in ('icons.js',): continue
    text = orig_t = p.read_text(encoding='utf8')
    for rx, fn in GENERIC:
        text = rx.sub(fn, text)
    if text != orig_t:
        text = ensure_import(p, text) if p.suffix == '.js' else text
        p.write_text(text, encoding='utf8')
        print(f'✓ generic {p}')

# ---------- остатки ----------
pat = re.compile(r'[\U0001F000-\U0001FAFF☀-➿⌘-⛿⬀-⯿■-◾←-⇿⭐★⚡✅❌⚠☕♻🟢⚪🟠🟧🟩✔✖▶►▼◆●]')
left = []
for p in files:
    if p.name == 'icons.js': continue
    for i, line in enumerate(p.read_text(encoding='utf8').splitlines(), 1):
        for m in pat.finditer(line):
            left.append(f'{p}:{i}: {m.group()} :: {line.strip()[:100]}')
if report:
    print('\n--- SPECIALS NOT FOUND ---'); print('\n'.join(report))
print('\n--- LEFTOVER ---')
print('\n'.join(left) if left else 'чисто')
