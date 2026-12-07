// The water clock as a date and plain speed steps (stage 4 part 4). No DOM, no water: times only.
//
// - Speeds are water seconds per second on screen. A StepClock turns a speed and a frame's time on
//   screen into whole water steps (each WATER_DT_S of water), carrying the remainder, so real time
//   (a fifteenth of a step a frame at 60 frames/s) and the fast steps keep their pace exactly. When
//   the steps are capped (the graphics card cannot keep up), the time not run is dropped, not owed,
//   so the clock does not race to catch up after.
// - The date: a start day of the year (the season setting's day) at CLOCK_START_HOUR, plus the water
//   time. A year of 365 days, no leap years.

export const SPEED_S_PER_S = { real: 1, min: 60, tenmin: 600, hour: 3600, sixhour: 6 * 3600, day: 86400, week: 7 * 86400 };   // water s per s on screen; the plan's steps (stage 4, decision 5)
export const CLOCK_START_HOUR = 6;                 // h; the clock starts at the season's day, 06:00 (Brad, decision 7)
export const SEASON_FOLLOWS_S_PER_S = 86400;       // water s per s from which the season follows the clock (Brad, decision 6)
export const SPEED_SHORT_SHARE = 0.9;              // under this share of the speed asked, the readout says what is reached; chosen
const DAY_S = 86400, YEAR_DAYS = 365;
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const MONTH_DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

// Whole steps for this frame: rate water s per s, dt s on screen, max steps at most, each step dtStep s of water.
export class StepClock {
  constructor(dtStep) { this.dtStep = dtStep; this.owed = 0; }
  take(rate, dt, max) {
    this.owed += rate * dt;
    let n = Math.floor(this.owed / this.dtStep + 1e-9);
    if (n >= max) { n = max; this.owed = Math.min(this.owed - n * this.dtStep, this.dtStep); }   // capped: what was not run is dropped
    else this.owed -= n * this.dtStep;
    if (this.owed < 0) this.owed = 0;
    return n;
  }
  reset() { this.owed = 0; }
}

// The date `seconds` of water time after the start: start is a day of the year (0 = 1 January,
// fractional, including the hour). Returns { dayOfYear (0-364, fractional), text: "15 July, 06:00" }.
export function clockDate(start, seconds) {
  const t = start + seconds / DAY_S;
  const doy = ((t % YEAR_DAYS) + YEAR_DAYS) % YEAR_DAYS;
  let d = Math.floor(doy), m = 0;
  while (d >= MONTH_DAYS[m]) { d -= MONTH_DAYS[m]; m++; }
  const mins = Math.floor((doy - Math.floor(doy)) * 24 * 60 + 1e-6), hh = Math.floor(mins / 60) % 24, mm = mins % 60;
  return { dayOfYear: doy, text: `${d + 1} ${MONTHS[m]}, ${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}` };
}
// The date when the season is keyed to a day of its own (a film's season keys, render_movie): that
// day, at the water clock's time of day.
export function seasonDate(start, seconds, seasonDay) {
  const frac = (((start + seconds / DAY_S) % 1) + 1) % 1;
  return clockDate(Math.floor(seasonDay) + frac, 0);
}
// A count of years as a film's clock: format with {n} for the count, rounded, thousands separated
// ("year {n}" -> "year 12,000").
export const yearsText = (years, format = '{n}') => format.replace('{n}', Math.round(years).toLocaleString('en-US'));
// The start for a season's day of the year: that day at CLOCK_START_HOUR.
export const clockStartFor = (dayOfYear) => Math.floor(dayOfYear) + CLOCK_START_HOUR / 24;

// A speed in plain words: "1 day/s", "3 h/s", "40 min/s", "12 s/s".
export function speedText(sPerS) {
  const units = [[7 * DAY_S, 'week', 'weeks'], [DAY_S, 'day', 'days'], [3600, 'h', 'h'], [60, 'min', 'min'], [1, 's', 's']];
  for (const [u, one, many] of units) {
    if (sPerS >= u * 0.95 || u === 1) {
      const v = sPerS / u, r = v >= 10 ? Math.round(v) : Math.round(v * 10) / 10;
      return `${r} ${r === 1 ? one : many}/s`;
    }
  }
  return '';
}
