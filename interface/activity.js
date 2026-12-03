// When to draw, and when to rest (decision 63). The page draws only while something is happening:
// the simulation is busy (main.js says when), or the view was touched in the last REDRAW_GRACE_MS
// (camera moves, hovering a tool, a setting). Otherwise no frame is requested at all, so a
// settled scene costs nothing on the GPU or CPU. It also rests while the tab is hidden, the canvas
// is off screen, or the window has been in the background for BLUR_REST_MS. Knows nothing about
// water: main.js passes busy(), and frame(now) does the work.
const REDRAW_GRACE_MS = 600;     // ms of frames after the last touch of the view (a camera drag's last move is drawn); chosen
const BLUR_REST_MS = 60000;      // ms in the background (window not focused) before the page rests; chosen (a second screen can still show it running for a minute)

export class Activity {
  constructor({ canvas, frame, busy }) {
    this.frame = frame;            // (now) => void: one frame of work
    this.busy = busy;              // () => bool: the simulation wants frames
    this.drawUntil = 0;
    this.fpsCap = 0;               // frames per second at most; 0: the display's own rate
    this.lastDrawn = -Infinity;
    this.pending = false;
    this.resting = false;          // true while no frame is requested
    this.hidden = document.visibilityState === 'hidden';
    this.offscreen = false;
    this.background = false;
    this.ticks = 0;                // frames run, for the checks
    this.chained = false;          // the next frame follows a drawn frame with no rest between
    this.started = false;          // no frames until the page has made its first landscape
    this._blurTimer = null;
    document.addEventListener('visibilitychange', () => { this.hidden = document.visibilityState === 'hidden'; if (!this.hidden) this.wake(); });
    window.addEventListener('blur', () => { clearTimeout(this._blurTimer); this._blurTimer = setTimeout(() => { this.background = true; }, BLUR_REST_MS); });
    window.addEventListener('focus', () => { clearTimeout(this._blurTimer); this.background = false; this.wake(); });
    // A click or a key in the page means someone is using it, even if the window's focus event
    // never came (2026-12-02: a report of rain doing nothing until "running" was pressed again).
    for (const type of ['pointerdown', 'keydown']) document.addEventListener(type, () => { if (this.background) { clearTimeout(this._blurTimer); this.background = false; } }, { capture: true, passive: true });
    if ('IntersectionObserver' in window) {
      new IntersectionObserver((es) => { this.offscreen = !es.some((e) => e.isIntersecting); if (!this.offscreen) this.wake(); }).observe(canvas);
    }
    window.addEventListener('resize', () => this.wake());
  }

  // The page cannot be seen, or has been left: no frames at all.
  get away() { return this.hidden || this.offscreen || this.background; }

  // Something on screen changed: draw for a moment.
  wake() {
    this.drawUntil = Math.max(this.drawUntil, performance.now() + REDRAW_GRACE_MS);
    this._request();
  }

  _request() {
    if (!this.started || this.pending || this.away) return;
    if (this.resting) this.chained = false;   // the next frame follows a rest, not the last frame
    this.pending = true; this.resting = false;
    requestAnimationFrame((now) => this._tick(now));
  }

  _tick(now) {
    this.pending = false;
    if (this.away) { this.resting = true; return; }
    const want = this.busy() || now < this.drawUntil;
    if (!want) { this.resting = true; return; }
    if (this.fpsCap > 0 && now - this.lastDrawn < 1000 / this.fpsCap - 2) { this._request(); return; }
    // chained: this frame follows the last drawn frame with no rest between, so the time since it
    // is the frame's own cost, however long (main.js's step governor reads it).
    const chained = this.chained;
    this.lastDrawn = now;
    this.ticks++;
    this.chained = true;
    this.frame(now, chained);
    this._request();
  }
}
