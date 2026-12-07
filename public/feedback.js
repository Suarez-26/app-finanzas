// Avisos, confirmaciones y animaciones compartidas por toda la app.
import autoAnimate from './vendor/auto-animate.js';
import { ICONS } from './vendor/icons.js';
import { T } from './texts.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const icon = (name) => `<svg class="i" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name] || ''}</svg>`;

export const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const Motion = window.Motion;

/** Anima con Motion; con «Reducir movimiento» solo hace un fundido corto. */
export function motion(target, keyframes, options = {}) {
  if (!Motion || !target || (target.length === 0)) return null;
  if (reducedMotion.matches) {
    if (!keyframes.opacity) return null;
    return Motion.animate(target, { opacity: keyframes.opacity }, { duration: 0.12 });
  }
  return Motion.animate(target, keyframes, options);
}
export const stagger = (step, opts) => (Motion ? Motion.stagger(step, opts) : 0);

/** Hoja que sube con un resorte corto. */
export function riseSheet(dialog) {
  if (reducedMotion.matches) return motion(dialog, { opacity: [0, 1] });
  const desktop = matchMedia('(min-width: 861px)').matches && !dialog.matches('.date-picker');
  const animation = motion(dialog, desktop ? { opacity: [0, 1], y: [24, 0], scale: [0.98, 1] } : { y: ['100%', '0%'] },
    { type: 'spring', bounce: 0.12, duration: 0.34 });
  // Sin transformación al terminar, los avisos fijos dentro de la hoja se ubican respecto a la pantalla
  animation?.finished.then(() => { dialog.style.transform = ''; });
  return animation;
}

// ---------- Avisos ----------

const TONES = {
  success: { icon: 'success', role: 'status', duration: 4000 },
  info: { icon: 'info', role: 'status', duration: 4000 },
  warning: { icon: 'warning', role: 'status', duration: 7000 },
  error: { icon: 'error', role: 'alert', duration: 8000 },
};
let stack;

// Una hoja modal vuelve inerte todo lo que está fuera de ella, así que los avisos viven dentro de la hoja abierta.
const SHEET_ORDER = ['confirm-sheet', 'date-picker', 'option-sheet', 'category-dialog', 'appearance-sheet', 'plan-period', 'dialog'];
const topSheet = () => SHEET_ORDER.map((id) => document.getElementById(id)).find((d) => d?.open) || null;
function placeStack() {
  const host = topSheet() || document.body;
  if (stack.parentElement !== host) host.append(stack);
}

function toastStack() {
  if (stack) { placeStack(); return stack; }
  stack = document.getElementById('toasts');
  autoAnimate(stack, { duration: reducedMotion.matches ? 0 : 220, easing: 'cubic-bezier(.2,.8,.2,1)' });
  document.querySelectorAll('dialog').forEach((d) => d.addEventListener('close', () => queueMicrotask(placeStack)));
  placeStack();
  return stack;
}

/**
 * Muestra un aviso abajo de la pantalla.
 * @param {string} text Qué pasó.
 * @param {{type?: 'success'|'info'|'warning'|'error', action?: {label: string, run: Function}, duration?: number}} options
 */
export function notify(text, { type = 'success', action, duration } = {}) {
  const tone = TONES[type] || TONES.info;
  const box = toastStack();
  while (box.children.length >= 3) box.firstElementChild._dismiss ? box.firstElementChild._dismiss() : box.firstElementChild.remove();
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.setAttribute('role', tone.role);
  el.innerHTML = `${icon(tone.icon)}<span class="toast-text">${esc(text)}</span>
    ${action ? `<button type="button" class="toast-action">${esc(action.label)}</button>` : ''}
    <button type="button" class="toast-close" aria-label="Cerrar aviso">${icon('close')}</button>`;
  let timer;
  let left = duration ?? (action ? Math.max(tone.duration, 5000) : tone.duration);
  let started;
  const remove = () => { clearTimeout(timer); el.remove(); };
  el._dismiss = remove;
  const startTimer = () => { started = Date.now(); timer = setTimeout(remove, left); };
  const pause = () => { clearTimeout(timer); left -= Date.now() - started; };
  el.addEventListener('pointerenter', pause);
  el.addEventListener('pointerleave', startTimer);
  el.addEventListener('focusin', pause);
  el.addEventListener('focusout', (e) => { if (!el.contains(e.relatedTarget)) startTimer(); });
  el.querySelector('.toast-close').addEventListener('click', remove);
  el.querySelector('.toast-action')?.addEventListener('click', async (e) => {
    const button = e.currentTarget;
    button.disabled = true;
    try { await action.run(); remove(); } catch (error) { remove(); notify(error.message || T.generic, { type: 'error' }); }
  });
  box.append(el);
  startTimer();
  return remove;
}

// ---------- Confirmaciones ----------

/**
 * Hoja de confirmación que nombra el objeto y la consecuencia. Devuelve true si la persona confirma.
 * @param {{title: string, body?: string, confirm: string, cancel?: string, tone?: 'danger'|'primary'}} copy
 */
export function askConfirm({ title, body = '', confirm, cancel = 'Cancelar', tone = 'danger' }) {
  const sheet = document.getElementById('confirm-sheet');
  sheet.innerHTML = `<form method="dialog" class="confirm-panel">
    <span class="confirm-icon ${tone}" aria-hidden="true">${icon(tone === 'danger' ? 'trash' : 'info')}</span>
    <h2 id="confirm-title">${esc(title)}</h2>
    ${body ? `<p id="confirm-body">${esc(body)}</p>` : ''}
    <div class="confirm-actions">
      <button type="submit" class="btn" value="cancel" autofocus>${esc(cancel)}</button>
      <button type="submit" class="btn ${tone === 'danger' ? 'danger-solid' : 'primary'}" value="ok">${esc(confirm)}</button>
    </div>
  </form>`;
  if (body) sheet.setAttribute('aria-describedby', 'confirm-body');
  else sheet.removeAttribute('aria-describedby');
  sheet.returnValue = '';
  return new Promise((resolve) => {
    sheet.addEventListener('close', () => resolve(sheet.returnValue === 'ok'), { once: true });
    sheet.showModal();
    riseSheet(sheet);
  });
}

/** Hoja para copiar un enlace cuando el portapapeles no está disponible. */
export function showCopySheet(title, value) {
  const sheet = document.getElementById('confirm-sheet');
  sheet.innerHTML = `<form method="dialog" class="confirm-panel">
    <span class="confirm-icon primary" aria-hidden="true">${icon('link')}</span>
    <h2 id="confirm-title">${esc(title)}</h2>
    <p id="confirm-body">Mantén presionado el enlace para copiarlo.</p>
    <input readonly value="${esc(value)}" aria-label="Enlace">
    <div class="confirm-actions"><button type="submit" class="btn primary" value="ok" autofocus>Listo</button></div>
  </form>`;
  sheet.querySelector('input')?.addEventListener('focus', (e) => e.currentTarget.select());
  sheet.showModal();
  riseSheet(sheet);
}

// ---------- Conexión ----------

/** Muestra el aviso persistente de falta de conexión y reintenta al volver. */
export function watchConnection(onBack) {
  const banner = document.getElementById('offline');
  const sync = () => {
    banner.hidden = navigator.onLine;
    document.body.classList.toggle('is-offline', !navigator.onLine);
  };
  banner.innerHTML = `${icon('offline')}<span>${esc(T.offlineBanner)}</span><button type="button" class="btn small">${esc(T.retryNow)}</button>`;
  banner.querySelector('button').addEventListener('click', async (e) => {
    const button = e.currentTarget;
    button.disabled = true;
    const text = banner.querySelector('span');
    try { await onBack(); banner.hidden = true; } catch {
      // Sigue sin conexión: se dice en el mismo aviso para que el toque no parezca ignorado
      text.textContent = 'Todavía sin conexión. Necesitas internet para actualizar tus datos.';
      setTimeout(() => { text.textContent = T.offlineBanner; }, 3000);
    } finally { button.disabled = false; }
  });
  addEventListener('offline', sync);
  addEventListener('online', async () => {
    sync();
    try { await onBack(); notify(T.online, { type: 'info' }); } catch { /* el siguiente intento lo resolverá */ }
  });
  sync();
}
