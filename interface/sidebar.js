// Sidebar, keys and pointer input. Generic: it knows nothing about terrain
// or water. The page's markup declares the controls (data-group toggles,
// data-param sliders, data-action buttons); this module reports what the
// person did through callbacks and shows the state it is given.

export class Sidebar {
  constructor(doc, { onChoose, onParam, onAction, onFlags, keys = {} }) {
    this.doc = doc;
    this.onChoose = onChoose; this.onParam = onParam; this.onAction = onAction; this.onFlags = onFlags;
    // Independent on/off buttons: .ctrl-toggles[data-flags] > button[data-value].
    for (const group of doc.querySelectorAll('.ctrl-toggles[data-flags]')) {
      group.addEventListener('click', (e) => {
        const b = e.target.closest('button[data-value]');
        if (!b) return;
        b.classList.toggle('tg-on');
        this.onFlags?.(group.dataset.flags, this.flags(group.dataset.flags));
      });
    }
    this.keys = keys;
    this.chosen = {};
    this.el = { hud: this._need('hud'), fatal: this._need('fatal'), line: this._need('stats-line'), box: this._need('stats-box'), toggle: this._need('stats-toggle'), help: this._need('help') };
    // The numbers box rolls up to one line (the family's default) or out to all lines; the choice is
    // remembered in this browser only.
    let rolled = true;
    try { rolled = localStorage.getItem('watershed-stats-rolled') !== 'false'; } catch { /* storage blocked */ }
    this._roll(rolled);
    this._need('stats-head').addEventListener('click', () => {
      this._roll(!this.el.box.classList.contains('rolled'));
      try { localStorage.setItem('watershed-stats-rolled', String(this.el.box.classList.contains('rolled'))); } catch { /* storage blocked */ }
    });
    for (const group of doc.querySelectorAll('.ctrl-toggles[data-group]')) {
      group.addEventListener('click', (e) => {
        const b = e.target.closest('button[data-value]');
        if (b) this.choose(group.dataset.group, b.dataset.value);
      });
    }
    this.params = {};
    for (const input of doc.querySelectorAll('input[data-param], select[data-param]')) {
      const name = input.dataset.param;
      this.params[name] = input;
      input.addEventListener(input.tagName === 'SELECT' ? 'change' : 'input', () => this.setParam(name, +input.value, true));
      this._showValue(name);
    }
    for (const b of doc.querySelectorAll('button[data-action]')) b.addEventListener('click', () => this.onAction?.(b.dataset.action));
    doc.addEventListener('keydown', (e) => {
      if (e.target.closest?.('input, select, textarea, button')) return;
      const k = (e.ctrlKey || e.metaKey ? 'ctrl+' : '') + (e.key.length === 1 ? e.key.toLowerCase() : e.key);
      const f = this.keys[k] ?? (e.ctrlKey || e.metaKey ? null : this.keys[e.key]);
      if (f) { e.preventDefault(); f(e); }
    });
  }

  _need(id) {
    const el = this.doc.getElementById(id);
    if (!el) throw new Error(`Sidebar: missing #${id} in the page`);
    return el;
  }

  // A toggle group: mark the button and report the choice.
  choose(group, value, fire = true) {
    const buttons = [...this.doc.querySelectorAll(`.ctrl-toggles[data-group="${group}"] button`)];
    if (!buttons.some((b) => b.dataset.value === value)) throw new Error(`Sidebar: no "${value}" in group "${group}"`);
    for (const b of buttons) b.classList.toggle('tg-on', b.dataset.value === value);
    this.chosen[group] = value;
    if (fire) this.onChoose?.(group, value);
  }
  show(group, value) { this.choose(group, value, false); }

  // Which buttons of a flag group are on, and setting them.
  flags(name) {
    return Object.fromEntries([...this.doc.querySelectorAll(`.ctrl-toggles[data-flags="${name}"] button`)].map((b) => [b.dataset.value, b.classList.contains('tg-on')]));
  }
  showFlags(name, values) {
    for (const b of this.doc.querySelectorAll(`.ctrl-toggles[data-flags="${name}"] button`)) b.classList.toggle('tg-on', !!values[b.dataset.value]);
  }

  // A slider: clamp to its range, show the value, report it.
  setParam(name, value, fire = true) {
    const input = this.params[name];
    if (!input) throw new Error(`Sidebar: no slider "${name}"`);
    const lo = +input.min, hi = +input.max;
    if (input.tagName !== 'SELECT' && Number.isFinite(lo) && Number.isFinite(hi)) value = Math.min(hi, Math.max(lo, value));
    input.value = value;
    this._showValue(name);
    if (fire) this.onParam?.(name, +input.value);
  }
  param(name) { return +this.params[name].value; }
  _showValue(name) {
    const input = this.params[name], out = this.doc.getElementById(`${name}-val`);
    if (!out) return;
    const v = +input.value, digits = +(input.dataset.digits ?? 0);
    out.textContent = `${v.toFixed(digits)}${input.dataset.unit ? ` ${input.dataset.unit}` : ''}`;
  }
  // Text shown next to a slider instead of its raw value.
  showText(name, text) { const out = this.doc.getElementById(`${name}-val`); if (out) out.textContent = text; }

  _roll(rolled) {
    this.el.box.classList.toggle('rolled', rolled);
    this.el.toggle.textContent = rolled ? '\u25BE' : '\u25B4';
    this.el.toggle.setAttribute('aria-expanded', String(!rolled));
  }
  // All the numbers (lines) and the one-line summary shown when rolled up.
  setHud(lines, oneLine = '') { this.el.hud.innerHTML = lines.join('\n'); this.el.line.innerHTML = oneLine; }
  // The key list under the view: shown while paused, unless hidden with H.
  setHelpVisible(on) { this.el.help.classList.toggle('hidden', !on); this.el.help.classList.toggle('shown', on); }
  showFatal(message) { this.el.fatal.hidden = false; this.el.fatal.textContent = message; }
}

// Pointer on the canvas: reports the position in normalised device coordinates,
// clicks and left-button strokes. Right and middle buttons are left to the camera.
// Touch (decision 64): one finger is the left button; a second finger ends the stroke (two
// fingers move the camera); holding one finger still for LONG_PRESS_MS asks for the value there.
const LONG_PRESS_MS = 550;      // ms; chosen (iOS's own long press is about 500)
const LONG_PRESS_SLOP_PX = 10;  // px a finger may wander and still be a long press; chosen
const CLICK_SLOP_PX = 5;        // px a mouse may move between press and release and still click (the look tool's click); chosen
const CLICK_MS = 500;           // ms a click takes at most; chosen
export class Pointer {
  constructor(canvas, handlers) {
    this.canvas = canvas;
    this.h = handlers;
    this.ndc = null;          // {x, y} in [-1, 1] while over the canvas
    this.stroking = false;
    this.touches = new Set();
    this._press = null;
    canvas.addEventListener('pointermove', (e) => {
      this._move(e);
      if (this._press && e.pointerId === this._press.id && Math.hypot(e.clientX - this._press.x, e.clientY - this._press.y) > LONG_PRESS_SLOP_PX) this._cancelPress();
    });
    canvas.addEventListener('pointerleave', () => { if (!this.stroking) this.ndc = null; });
    canvas.addEventListener('pointerdown', (e) => {
      this._move(e);
      if (e.pointerType === 'touch') {
        this.touches.add(e.pointerId);
        if (this.touches.size > 1) {   // two fingers: the camera's, not the tool's
          this._cancelPress();
          if (this.stroking) { this.stroking = false; this.h.onStrokeEnd?.(); }
          return;
        }
        if (this.h.wantsLongPress?.()) {
          const p = { id: e.pointerId, x: e.clientX, y: e.clientY };
          p.timer = setTimeout(() => { if (this._press === p) { this._press = null; this.h.onLongPress?.(p.x, p.y); } }, LONG_PRESS_MS);
          this._press = p;
        }
      }
      if (e.button !== 0) return;
      // The look tool's click (a mouse press and release that hardly moves): the camera turns on a drag.
      if (e.pointerType !== 'touch' && this.h.wantsLookClick?.()) this._click = { id: e.pointerId, x: e.clientX, y: e.clientY, t: performance.now() };
      if (this.h.wantsClick?.()) { this.h.onClick?.(); return; }
      if (!this.h.wantsStroke?.()) return;
      canvas.setPointerCapture(e.pointerId);
      this.stroking = true;
      this.h.onStrokeStart?.();
    });
    const end = (e) => {
      if (e.pointerType === 'touch') { this.touches.delete(e.pointerId); if (this._press?.id === e.pointerId) this._cancelPress(); }
      const c = this._click; this._click = null;
      if (c && e.type === 'pointerup' && c.id === e.pointerId && Math.hypot(e.clientX - c.x, e.clientY - c.y) <= CLICK_SLOP_PX && performance.now() - c.t <= CLICK_MS) this.h.onLookClick?.(e.clientX, e.clientY);
      if (!this.stroking || e.button !== 0) return;
      this.stroking = false;
      this.h.onStrokeEnd?.();
    };
    canvas.addEventListener('pointerup', end);
    canvas.addEventListener('pointercancel', end);
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  }
  _cancelPress() { if (this._press) clearTimeout(this._press.timer); this._press = null; }
  _move(e) {
    const r = this.canvas.getBoundingClientRect();
    this.ndc = { x: ((e.clientX - r.left) / r.width) * 2 - 1, y: -((e.clientY - r.top) / r.height) * 2 + 1 };
  }
}
