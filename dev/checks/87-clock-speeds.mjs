// The clock and its speed steps (stage 4 part 4; interface/clock.js; decision 104).
// In Node:
// 1. Each speed step's water time per second on screen, at 60 and at 30 frames/s, uncapped: exact
//    to one step over 10 s; capped, the time not run is dropped, not owed.
// 2. The date: the season's day at 06:00, across midnight and across the year's end.
// In the page (its own loop):
// 3. Full power starts at 10 min/s, and the readout gives the date ("15 July, 06:00 · ...").
// 4. 1 week/s, beyond what the graphics card reaches here: the readout says "asked 1 week/s,
//    running ..." and the speed reached is what the water clock shows.
// 5. At 1 day/s the season follows the clock: once the date passes midnight, the season's day is
//    the clock's day.
import { StepClock, SPEED_S_PER_S, clockDate, clockStartFor, speedText } from '../../interface/clock.js';

export const name = 'the clock: speed steps, the date, the season following';

const DT_STEP = 0.25;            // s of water a step (WATER_DT_S)
// ms allowed for 1 day/s to pass midnight (18 h of water). The chosen 60 s plus 10 %: Brad accepted a clock about
// 10 % slower on 2026-12-27, as the cost of the friction shear and the rooted-ground rule (decisions 141, 143, 148).
// It covers those two only. Anything that slows the clock further needs an answer of its own.
const DAY_LIMIT_MS = 66000;
const WEEK_SETTLE_MS = 12000;    // ms at 1 week/s before measuring, for the governor to settle; chosen (open item 40: it gives steps back 1.5 times every 2 s or so, 15 to 109 in 10 s at 1024)
const WEEK_SPAN_MS = 4000;       // ms the meter and the water clock are compared over; chosen
const POLL_MS = 100;             // ms between the check's own samples of the water clock; chosen

export async function run(page) {
  const out = {};
  // 1. Steps.
  const rows = [];
  for (const fps of [60, 30]) for (const [key, rate] of Object.entries(SPEED_S_PER_S)) {
    const c = new StepClock(DT_STEP); let n = 0;
    for (let f = 0; f < 10 * fps; f++) n += c.take(rate, 1 / fps, Infinity);
    const got = n * DT_STEP, want = rate * 10;
    if (Math.abs(got - want) > DT_STEP + 1e-9) throw new Error(`${key} at ${fps} frames/s: ${got} s of water in 10 s, want ${want}`);
    if (fps === 60) rows.push(`${key} ${got / 10} s/s`);
  }
  { const c = new StepClock(DT_STEP); let n = 0; for (let f = 0; f < 60; f++) n += c.take(SPEED_S_PER_S.week, 1 / 60, 100); c.take(0, 0, 100);
    if (n !== 6000 || c.owed > DT_STEP) throw new Error(`capped at 100 steps a frame: ${n} steps in 60 frames, ${c.owed} s still owed`); }
  out.steps = `exact at 60 and 30 frames/s: ${rows.join(', ')}; capped, nothing owed`;
  // 2. The date.
  const s = clockStartFor(195);
  const dates = [[0, '15 July, 06:00'], [9600, '15 July, 08:40'], [18 * 3600 - 60, '15 July, 23:59'], [18 * 3600, '16 July, 00:00']].map(([t, w]) => { const d = clockDate(s, t).text; if (d !== w) throw new Error(`the date ${t} s after 15 July 06:00 is "${d}", not "${w}"`); return d; });
  const ny = clockDate(clockStartFor(364), 18 * 3600).text, ny2 = clockDate(clockStartFor(364), 18 * 3600 + 86400 * 31).text;
  if (ny !== '1 January, 00:00' || ny2 !== '1 February, 00:00') throw new Error(`across the year's end: "${ny}", "${ny2}"`);
  if (speedText(3 * 3600) !== '3 h/s' || speedText(86400) !== '1 day/s') throw new Error(`speed words: ${speedText(3 * 3600)}, ${speedText(86400)}`);
  out.date = `${dates.join(' / ')}; 31 December 06:00 + 18 h is ${ny}`;

  // 3-5. The page.
  const p = await page.evaluate(async ({ dayLimit, weekSettle, weekSpan, P_POLL }) => {
    const w = window.watershed, res = {}, hud = () => document.getElementById('hud').innerText;
    const frames = (n) => new Promise((r) => { let k = 0; const f = () => (++k >= n ? r() : requestAnimationFrame(f)); requestAnimationFrame(f); });
    w.resume();
    try {
      res.lit = document.querySelector('[data-group="clockSpeed"] .tg-on')?.dataset.value;
      res.speed = w.state.clockSpeed; res.power = w.state.power;
      w.setRestWhenSettled(false); w.wakeSim();
      await frames(10);
      res.dateLine = hud().split('\n').find((l) => / · /.test(l) && /\d{2}:\d{2}/.test(l));
      // 4. 1 week/s.
      // The governor settles first (WEEK_SETTLE_MS); then the meter's readings over WEEK_SPAN_MS are
      // set against the water clock over the same span. Over 4 s from the switch, with the GPU
      // shared in the full suite, the meter's last second (1022 s/s) and the 4 s mean (1565 s/s) differed
      // by half while the steps were still settling (2026-12-03).
      w.sidebar.choose('clockSpeed', 'week');
      await new Promise((r) => setTimeout(r, weekSettle));
      // Each of the meter's windows set against the water clock sampled by the check itself every
      // POLL_MS over the same window (the meter's own start and end, as it records them): the
      // meter's arithmetic against an independent sampling. An unweighted mean of readings against
      // a 4 s span was off by half in the full suite (2026-12-03), as windows differ in length.
      const c0 = performance.now(), samples = [], wins = [];
      let lastWall = w.state.meter?.wall;
      while (performance.now() - c0 < weekSpan) {
        await new Promise((r) => setTimeout(r, P_POLL));
        samples.push([performance.now(), w.water.time]);
        const m = w.state.meter;
        if (m && m.wall !== lastWall && m.rate > 0) { wins.push({ from: lastWall, to: m.wall, rate: m.rate }); lastWall = m.wall; }
      }
      const at = (t) => { let best = samples[0]; for (const s of samples) if (Math.abs(s[0] - t) < Math.abs(best[0] - t)) best = s; return best; };
      const judged = wins.filter((x) => x.from > c0 + P_POLL && x.to < performance.now() - P_POLL).map((x) => { const a = at(x.from), b = at(x.to); return { rate: x.rate, clock: (b[1] - a[1]) / ((b[0] - a[0]) / 1000), ms: x.to - x.from }; });
      const worst = judged.reduce((m, x) => Math.max(m, Math.abs(x.clock - x.rate) / x.rate), 0);
      res.week = { line: hud().split('\n').find((l) => l.startsWith('asked')), reached: judged.at(-1)?.rate ?? null, windows: judged.length, worst, clock: judged.at(-1)?.clock ?? null, steps: w.stepsNow() };
      // 5. 1 day/s, until the date passes midnight.
      w.sidebar.choose('clockSpeed', 'day');
      const start = Math.floor((await import('/interface/clock.js')).clockDate(w.state.clockStart, w.water.time).dayOfYear), c1 = performance.now();
      const { clockDate } = await import('/interface/clock.js');
      while (performance.now() - c1 < dayLimit && Math.floor(clockDate(w.state.clockStart, w.water.time).dayOfYear) === start) await new Promise((r) => setTimeout(r, 200));
      await frames(3);
      res.day = { start, now: Math.floor(clockDate(w.state.clockStart, w.water.time).dayOfYear), season: w.state.seasonDay, viewDay: w.view.day.value, waterH: w.water.time / 3600, ms: Math.round(performance.now() - c1) };
      return res;
    } finally {
      w.setPower(w.state.power); w.setRestWhenSettled(null); w.pause();
    }
  }, { dayLimit: DAY_LIMIT_MS, weekSettle: WEEK_SETTLE_MS, weekSpan: WEEK_SPAN_MS, P_POLL: POLL_MS });
  if (p.power === 'full' && (p.lit !== 'tenmin' || p.speed !== 'tenmin')) throw new Error(`full power did not start at 10 min/s (lit ${p.lit}, speed ${p.speed})`);
  if (!p.dateLine || !/^\d{1,2} [A-Z][a-z]+, \d{2}:\d{2} · /.test(p.dateLine)) throw new Error(`the readout has no date line (${p.dateLine})`);
  out.start = `${p.power} at ${p.lit}; readout "${p.dateLine}"`;
  if (!p.week.line || !/^asked 1 week\/s, running /.test(p.week.line)) throw new Error(`at 1 week/s the readout does not say what is reached (${p.week.line ?? 'no line'}; reached ${p.week.reached})`);
  if (!(p.week.windows >= 2)) throw new Error(`at 1 week/s only ${p.week.windows} of the meter's windows fell inside ${WEEK_SPAN_MS / 1000} s`);
  if (!(p.week.worst < 0.25)) throw new Error(`at 1 week/s the meter's speed differs from the water clock over the same window by ${(p.week.worst * 100).toFixed(0)} % (last: ${p.week.reached} against ${p.week.clock})`);
  out.week = `"${p.week.line}" (${p.week.steps} steps a frame; ${p.week.windows} meter windows within ${(p.week.worst * 100).toFixed(1)} % of the water clock)`;
  if (p.day.now === p.day.start) throw new Error(`at 1 day/s the date did not pass midnight in ${DAY_LIMIT_MS / 1000} s (${p.day.waterH.toFixed(1)} h of water)`);
  if (p.day.season !== p.day.now || Math.round(p.day.viewDay) !== p.day.now) throw new Error(`at 1 day/s the season did not follow the clock: clock day ${p.day.now}, season ${p.day.season}, drawn ${p.day.viewDay}`);
  out.day = `day ${p.day.start} to ${p.day.now} in ${(p.day.ms / 1000).toFixed(1)} s (${p.day.waterH.toFixed(1)} h of water); the season and the colours followed`;
  return out;
}
