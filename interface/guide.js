// The "? guide": a short tour, one idea per step, as in the river, coast and flume interfaces.
// A spotlight lights one part of the page and a card beside it explains it; back / next, Esc or ?
// closes it, arrow keys and Enter move through it. The model keeps running behind it.
// Steps: [{ id, target: selector | [selectors] | () => Element | null, title, text: '<p>...</p>' }].
// Options: prepare(elements) runs before a step is placed (the page can open a panel or scroll the
// step's controls into view; a returned promise places the step again when it settles), and
// onClose() runs when the guide closes.

export class Guide {
  constructor(doc, steps, { prepare = null, onClose = null } = {}) {
    this.doc = doc; this.steps = steps; this.i = 0; this.open = false;
    this.prepare = prepare; this.onClose = onClose; this.turn = 0;
    this.spot = doc.createElement('div'); this.spot.id = 'guide-spot'; this.spot.hidden = true;
    this.card = doc.createElement('div'); this.card.id = 'guide-card'; this.card.hidden = true;
    doc.body.append(this.spot, this.card);
    this.card.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-g]');
      if (!b) return;
      if (b.dataset.g === 'next') this.go(this.i + 1);
      else if (b.dataset.g === 'back') this.go(this.i - 1);
      else this.close();
    });
    doc.addEventListener('keydown', (e) => {
      if (!this.open) return;
      if (e.key === 'Escape') { e.stopPropagation(); this.close(); }
      else if (e.key === 'ArrowRight' || e.key === 'Enter') { e.stopPropagation(); e.preventDefault(); this.go(this.i + 1); }
      else if (e.key === 'ArrowLeft') { e.stopPropagation(); e.preventDefault(); this.go(this.i - 1); }
    }, true);
    window.addEventListener('resize', () => { if (this.open) this._place(); });
  }

  toggle() { if (this.open) this.close(); else this.show(this.i); }
  show(i = 0) { this.open = true; this.spot.hidden = false; this.card.hidden = false; this.go(i); }
  close() { this.open = false; this.spot.hidden = true; this.card.hidden = true; this.turn++; this.onClose?.(); }
  go(i) {
    if (i >= this.steps.length) { this.close(); this.i = 0; return; }
    this.i = Math.max(0, i);
    const s = this.steps[this.i];
    this.card.innerHTML = `<div class="g-title"><span>${s.title}</span><span>${this.i + 1} / ${this.steps.length}</span></div>${s.text}`
      + `<div class="g-nav"><button data-g="back"${this.i === 0 ? ' disabled' : ''}>&#9664; back</button><button data-g="close">&#10005;</button>`
      + `<button data-g="next">${this.i === this.steps.length - 1 ? 'done' : 'next &#9654;'}</button></div>`;
    const turn = ++this.turn;
    const ready = this.prepare?.(this._elements(s));
    this._place();
    if (ready?.then) ready.then(() => { if (this.open && turn === this.turn) this._place(); });
  }

  // A slider or a number box stands for its whole row, so its name and value are lit and scrolled into view with it.
  _elements(s) {
    const t = typeof s.target === 'function' ? s.target() : s.target;
    return (Array.isArray(t) ? t : [t]).filter(Boolean).map((x) => (typeof x === 'string' ? this.doc.querySelector(x) : x)).filter(Boolean)
      .map((el) => (el.matches('input') && el.closest('.ctrl-row')) || el);
  }

  _target(s) {
    const list = this._elements(s);
    if (!list.length) return null;
    const r = list.map((el) => el.getBoundingClientRect());
    return { left: Math.min(...r.map((q) => q.left)), top: Math.min(...r.map((q) => q.top)), right: Math.max(...r.map((q) => q.right)), bottom: Math.max(...r.map((q) => q.bottom)) };
  }

  _place() {
    const r = this._target(this.steps[this.i]), pad = 6, vw = innerWidth, vh = innerHeight;
    const cw = this.card.offsetWidth, ch = this.card.offsetHeight;
    if (!r) {   // nothing to point at: centre the card over the view, no spotlight hole
      Object.assign(this.spot.style, { left: `${vw / 2}px`, top: `${vh / 2}px`, width: '0px', height: '0px' });
      Object.assign(this.card.style, { left: `${Math.max(12, (vw - 329 - cw) / 2)}px`, top: `${Math.max(12, (vh - ch) / 2)}px` });
      return;
    }
    Object.assign(this.spot.style, { left: `${r.left - pad}px`, top: `${r.top - pad}px`, width: `${r.right - r.left + 2 * pad}px`, height: `${r.bottom - r.top + 2 * pad}px` });
    // Beside the target: left of it if it is in the sidebar, else below or above it.
    let x, y;
    if (r.left > vw * 0.6) { x = r.left - cw - 18; y = Math.min(Math.max(12, r.top), vh - ch - 12); }
    else { x = Math.min(Math.max(12, r.left), vw - cw - 12); y = r.bottom + 14 + ch < vh ? r.bottom + 14 : Math.max(12, r.top - ch - 14); }
    Object.assign(this.card.style, { left: `${x}px`, top: `${y}px` });
  }
}
