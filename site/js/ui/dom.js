/* DEADPIXEL UI primitives: query, element creation, toasts, and dialogs. */

export const $ = (sel, root = document) => root.querySelector(sel);

export const el = (tag, cls, html) => {
  const element = document.createElement(tag);
  if (cls) element.className = cls;
  if (html != null) element.innerHTML = html;
  return element;
};

export function row(label, inputEl) {
  const r = el('div', 'dlg-row');
  r.appendChild(el('label', null, label));
  r.appendChild(inputEl);
  return r;
}

export function numInput(value, min, max) {
  const input = el('input');
  input.type = 'number';
  input.value = value;
  input.min = min;
  input.max = max;
  return input;
}

let toastBox = null;
export function toast(msg, isErr = false) {
  if (!toastBox) {
    toastBox = el('div');
    toastBox.id = 'toasts';
    document.body.appendChild(toastBox);
  }
  const t = el('div', 'toast' + (isErr ? ' err' : ''), msg);
  toastBox.appendChild(t);
  setTimeout(() => { t.style.opacity = '0'; t.style.transition = 'opacity .4s'; }, 2200);
  setTimeout(() => t.remove(), 2700);
}

export function dialog(title, bodyBuilder, buttons) {
  return new Promise((resolve) => {
    const scrim = el('div', 'dlg-scrim');
    const dlg = el('div', 'dlg');
    dlg.appendChild(el('h3', null, title));
    const body = el('div', 'dlg-body');
    dlg.appendChild(body);
    const ctl = bodyBuilder(body) || {};
    const foot = el('div', 'dlg-foot');
    const close = (val) => { scrim.remove(); document.removeEventListener('keydown', onKey, true); resolve(val); };
    for (const b of buttons) {
      const btn = el('button', 'btn' + (b.primary ? ' primary' : ''), b.label);
      btn.addEventListener('click', async () => {
        const v = b.value ? (typeof b.value === 'function' ? await b.value(ctl) : b.value) : null;
        if (v === '__invalid__') return;
        close(v);
      });
      foot.appendChild(btn);
    }
    dlg.appendChild(foot);
    scrim.appendChild(dlg);
    const onKey = (e) => {
      if (e.key === 'Escape') { e.stopPropagation(); close(null); }
      if (e.key === 'Enter' && !(e.target.tagName === 'TEXTAREA')) {
        e.stopPropagation();
        const primary = buttons.find((b) => b.primary);
        if (primary) foot.querySelector('.primary')?.click();
      }
    };
    document.addEventListener('keydown', onKey, true);
    scrim.addEventListener('pointerdown', (e) => { if (e.target === scrim) close(null); });
    $('#dialogs').appendChild(scrim);
    const firstInput = dlg.querySelector('input,select');
    if (firstInput) { firstInput.focus(); firstInput.select?.(); }
  });
}
