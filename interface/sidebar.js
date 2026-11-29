// Sidebar, keys and pointer input. Knows nothing about terrain or water:
// it reports what the person asked for through callbacks and shows state
// it is given.

export const TOOLS = ['look', 'raise', 'lower', 'smooth', 'flatten'];

export class Sidebar {
  constructor(doc, handlers) {
    this.doc = doc;
    this.h = handlers;
    const $ = (id) => {
      const el = doc.getElementById(id);
      if (!el) throw new Error(`Sidebar: missing #${id} in the page`);
      return el;
    };
    this.el = {
      exag: $('exag'), exagVal: $('exag-val'), radius: $('radius'), radiusVal: $('radius-val'),
      strength: $('strength'), strengthVal: $('strength-val'), seed: $('seed'), grid: $('grid'),
      hud: $('hud'), fatal: $('fatal'),
    };
    for (const group of doc.querySelectorAll('.ctrl-toggles[data-group]')) {
      group.addEventListener('click', (e) => {
        const b = e.target.closest('button[data-value]');
        if (b) this._choose(group.dataset.group, b.dataset.value);
      });
    }
    this.el.exag.addEventListener('input', () => this._exag(+this.el.exag.value, true));
    this.el.radius.addEventListener('input', () => this._radius(+this.el.radius.value, true));
    this.el.strength.addEventListener('input', () => this._strength(+this.el.strength.value / 100, true));
    doc.addEventListener('keydown', (e) => this._key(e));
  }

  _choose(group, value) {
    if (group === 'view') { this.showView(value); this.h.onView?.(value); }
    else if (group === 'tool') { this.showTool(value); this.h.onTool?.(value); }
    else if (group === 'start') this.h.onNew?.({ kind: value, seed: Math.max(0, Math.floor(+this.el.seed.value || 0)), size: +this.el.grid.value });
  }

  _mark(group, value) {
    for (const b of this.doc.querySelectorAll(`.ctrl-toggles[data-group="${group}"] button`)) b.classList.toggle('tg-on', b.dataset.value === value);
  }
  showView(v) { this._mark('view', v); this.view = v; }
  showTool(t) { this._mark('tool', t); this.tool = t; }

  _exag(x, fire) { this.el.exag.value = x; this.el.exagVal.textContent = `${x}`; if (fire) this.h.onExaggeration?.(x); }
  _radius(r, fire) { this.el.radius.value = r; this.el.radiusVal.textContent = `${Math.round(r)} m`; if (fire) this.h.onBrush?.({ radius: r }); }
  _strength(s, fire) { this.el.strength.value = Math.round(s * 100); this.el.strengthVal.textContent = `${Math.round(s * 100)} %`; if (fire) this.h.onBrush?.({ strength: s }); }
  showBrush({ radius, strength }) { if (radius !== undefined) this._radius(radius, false); if (strength !== undefined) this._strength(strength, false); }
  showExaggeration(x) { this._exag(x, false); }

  _key(e) {
    if (e.target.closest?.('input, select, textarea')) return;
    const n = '12345'.indexOf(e.key);
    if (n >= 0) { this._choose('tool', TOOLS[n]); return; }
    const k = e.key.toLowerCase();
    if (k === 'v') this._choose('view', this.view === 'plan' ? 'orbit' : 'plan');
    else if (k === '[' || k === ']') this._radius(Math.min(2000, Math.max(30, +this.el.radius.value * (k === ']' ? 1.25 : 0.8))), true);
    else if (k === ',' || k === '.') this._strength(Math.min(1, Math.max(0.01, +this.el.strength.value / 100 + (k === '.' ? 0.1 : -0.1))), true);
  }

  setHud(lines) { this.el.hud.innerHTML = lines.join('\n'); }
  showFatal(message) { this.el.fatal.hidden = false; this.el.fatal.textContent = message; }
}

// Pointer on the canvas: reports the position in normalised device coordinates
// and left-button strokes. Right and middle buttons are left to the camera.
export class Pointer {
  constructor(canvas, handlers) {
    this.canvas = canvas;
    this.h = handlers;
    this.ndc = null;          // {x, y} in [-1, 1] while over the canvas
    this.stroking = false;
    canvas.addEventListener('pointermove', (e) => this._move(e));
    canvas.addEventListener('pointerleave', () => { if (!this.stroking) this.ndc = null; });
    canvas.addEventListener('pointerdown', (e) => {
      this._move(e);
      if (e.button !== 0 || !this.h.wantsStroke?.()) return;
      canvas.setPointerCapture(e.pointerId);
      this.stroking = true;
      this.h.onStrokeStart?.();
    });
    const end = (e) => {
      if (!this.stroking || e.button !== 0) return;
      this.stroking = false;
      this.h.onStrokeEnd?.();
    };
    canvas.addEventListener('pointerup', end);
    canvas.addEventListener('pointercancel', end);
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  }
  _move(e) {
    const r = this.canvas.getBoundingClientRect();
    this.ndc = { x: ((e.clientX - r.left) / r.width) * 2 - 1, y: -((e.clientY - r.top) / r.height) * 2 + 1 };
  }
}
