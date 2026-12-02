import { ic } from './icons.js';
// UI-хелперы: тосты, модалки, прогресс, подтверждения.
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export function toast(title, text = '', kind = 'ok', ms = 4200) {
  const root = $('#toasts');
  const el = document.createElement('div');
  el.className = 'toast ' + (kind === 'ok' ? '' : kind);
  el.innerHTML = `<div class="t-ic">${ic(kind === 'err' ? 'alert' : kind === 'warn' ? 'info' : 'check', 18)}</div>
    <div class="t-body"><b>${esc(title)}</b>${text ? `<div class="small muted">${esc(text)}</div>` : ''}</div>
    <button class="t-close" title="Закрыть">${ic('x', 16)}</button>`;
  el.querySelector('.t-close').onclick = () => el.remove();
  root.appendChild(el);
  if (ms > 0) setTimeout(() => el.remove(), ms);
  return el;
}

/** Модалка: openModal({title, sub, body(el), actions:[{label, primary, danger, onClick(close)}], wide}) → close */
export function openModal({ title, sub = '', body, actions = [], wide = false, onClose } = {}) {
  const root = $('#modal-root');
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';
  const modal = document.createElement('div');
  modal.className = 'modal' + (wide ? ' wide' : '');
  modal.setAttribute('role', 'dialog');
  modal.setAttribute('aria-modal', 'true');
  modal.setAttribute('aria-label', title || 'Диалог');
  modal.innerHTML = `
    <h2>${esc(title)}</h2>
    ${sub ? `<div class="m-sub">${sub}</div>` : ''}
    <div class="m-body"></div>
    <div class="m-actions"></div>`;
  overlay.appendChild(modal);
  root.appendChild(overlay);

  const previousFocus = document.activeElement;
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    document.removeEventListener('keydown', onKeydown);
    overlay.remove();
    if (previousFocus?.isConnected) previousFocus.focus();
    onClose && onClose();
  };
  function onKeydown(e) {
    if (root.lastElementChild !== overlay) return;
    if (e.key === 'Escape') { e.preventDefault(); close(); return; }
    if (e.key !== 'Tab') return;
    const focusable = [...modal.querySelectorAll('button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])')].filter(el => el.getClientRects().length);
    if (!focusable.length) { e.preventDefault(); modal.focus(); return; }
    const first = focusable[0], last = focusable[focusable.length - 1];
    if (e.shiftKey && (document.activeElement === first || !modal.contains(document.activeElement))) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && (document.activeElement === last || !modal.contains(document.activeElement))) { e.preventDefault(); first.focus(); }
  }
  modal.tabIndex = -1;
  overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });
  document.addEventListener('keydown', onKeydown);

  const bodyEl = modal.querySelector('.m-body');
  if (typeof body === 'string') bodyEl.innerHTML = body;
  else if (body) bodyEl.appendChild(body);

  const actionsEl = modal.querySelector('.m-actions');
  for (const a of actions) {
    const b = document.createElement('button');
    b.className = 'btn' + (a.primary ? ' primary' : '') + (a.danger ? ' danger' : '') + (a.ghost ? ' ghost' : '');
    b.textContent = a.label;
    b.onclick = async () => {
      if (a.onClick) {
        b.disabled = true;
        try { await a.onClick(close); } catch (e) { toast('Ошибка', e.message, 'err'); }
        b.disabled = false;
      } else close();
    };
    actionsEl.appendChild(b);
  }
  if (!actions.length) actionsEl.remove();
  requestAnimationFrame(() => { if (!closed && root.lastElementChild === overlay) (modal.querySelector('input:not([type=hidden]):not([disabled]), select:not([disabled]), textarea:not([disabled]), button:not([disabled]), a[href]') || modal).focus(); });
  return { close, modal, body: bodyEl };
}

export function confirmDialog(title, text, { danger = false, okLabel = 'Подтвердить' } = {}) {
  return new Promise((resolve) => {
    const m = openModal({
      title,
      body: `<p style="margin:6px 0 0;color:var(--muted)">${esc(text)}</p>`,
      actions: [
        { label: 'Отмена', ghost: true, onClick: (close) => { close(); resolve(false); } },
        { label: okLabel, danger, primary: !danger, onClick: (close) => { close(); resolve(true); } },
      ],
      onClose: () => resolve(false),
    });
    return m;
  });
}

/** Прогресс-оверлей. */
export function progressOverlay(title) {
  const root = $('#progress-root');
  root.classList.remove('hidden');
  root.innerHTML = `
    <div class="progress-box">
      <h3>${esc(title)}</h3>
      <div class="p-sub" data-sub>Подготовка…</div>
      <div class="progress"><i data-bar></i></div>
      <div class="p-num"><span data-left></span><span data-right></span></div>
      <div class="p-actions"><button class="btn ghost" data-cancel>Отмена</button></div>
    </div>`;
  const controller = new AbortController();
  root.querySelector('[data-cancel]').onclick = () => controller.abort();
  return {
    signal: controller.signal,
    update({ doneBytes = 0, totalBytes = 0, doneCount = 0, total = 0, sub = '' } = {}) {
      const pct = totalBytes ? Math.min(100, (doneBytes / totalBytes) * 100) : (total ? (doneCount / total) * 100 : 0);
      root.querySelector('[data-bar]').style.width = pct + '%';
      root.querySelector('[data-left]').textContent = `${fmtBytes(doneBytes)} / ${fmtBytes(totalBytes)}`;
      root.querySelector('[data-right]').textContent = total ? `${doneCount} / ${total} файлов` : '';
      if (sub) root.querySelector('[data-sub]').textContent = sub;
    },
    close() { root.classList.add('hidden'); root.innerHTML = ''; },
    fail(msg) {
      const sub = root.querySelector('[data-sub]');
      if (sub) { sub.textContent = 'Ошибка: ' + msg; sub.style.color = 'var(--danger)'; }
      const btn = root.querySelector('[data-cancel]');
      if (btn) { btn.textContent = 'Закрыть'; btn.onclick = () => this.close(); btn.disabled = false; }
    },
  };
}

export function fmtBytes(n) {
  if (!Number.isFinite(n) || n <= 0) return '0 Б';
  const u = ['Б', 'КБ', 'МБ', 'ГБ'];
  let i = 0;
  while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  return `${n.toFixed(n < 10 && i > 0 ? 1 : 0)} ${u[i]}`;
}

export function fmtDate(ts) {
  if (!ts) return '—';
  return new Date(ts).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' });
}

export function fmtAgo(ts) {
  if (!ts) return 'никогда';
  const d = Date.now() - ts;
  const m = Math.floor(d / 60000);
  if (m < 1) return 'только что';
  if (m < 60) return `${m} мин назад`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} ч назад`;
  const dd = Math.floor(h / 24);
  if (dd < 30) return `${dd} дн назад`;
  return fmtDate(ts);
}

export function debounce(fn, ms = 300) {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}
