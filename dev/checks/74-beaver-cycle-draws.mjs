// The colony cycle's draws (stage 3 part 3, decision 91), from the same functions the cycle uses,
// over many colonies with the seeded random stream:
// 1. occupancy: a colony leaves with BEAVER_LEAVE_PER_YR a year and never stays past 20 years, so
//    the mean stay is (1 - 0.75^20) / 0.25 = 3.99 years (Wright et al. 2003: an average of 4
//    years, range 1-20), within 4 standard errors, every stay 1-20 years;
// 2. dams per complex: lognormal, mean 4.7 and SD 2.0, 1 to 21 (Hafen et al. 2020);
// 3. dam heights: primary 1.33 m and secondary 0.87 m on average (Hafen et al. 2020), kept to 0.2-2.2 m.
export const name = 'beavers: the colony cycle draws as its sources';

const COLONIES = 20000, SIGMAS = 4;

export async function run(page) {
  return await page.evaluate(async (P) => {
    const { fail } = await import('/dev/lib/helpers.js');
    const w = window.watershed, C = w.constants, b = w.beaver, B = b.constructor;
    b.seed(2026);
    const stays = [];
    for (let k = 0; k < P.COLONIES; k++) { let age = 0; do age++; while (!B.leaves(age, b.random())); stays.push(age); }
    const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length, sd = (a) => { const m = mean(a); return Math.sqrt(a.reduce((x, y) => x + (y - m) ** 2, 0) / (a.length - 1)); };
    const p = C.BEAVER_LEAVE_PER_YR, n = C.BEAVER_MAX_STAY_YR, want = (1 - (1 - p) ** n) / p;
    const mStay = mean(stays), se = sd(stays) / Math.sqrt(P.COLONIES);
    if (Math.abs(mStay - want) > P.SIGMAS * se) fail(`mean stay ${mStay.toFixed(3)} years, expected ${want.toFixed(3)} (+/- ${(P.SIGMAS * se).toFixed(3)})`);
    if (Math.min(...stays) < 1 || Math.max(...stays) > n) fail(`stays run ${Math.min(...stays)}-${Math.max(...stays)} years, expected 1-${n}`);
    const firstYear = stays.filter((v) => v === 1).length / P.COLONIES;
    if (Math.abs(firstYear - p) > P.SIGMAS * Math.sqrt(p * (1 - p) / P.COLONIES)) fail(`${(firstYear * 100).toFixed(1)} % left after a year, expected ${p * 100} %`);
    const sizes = []; for (let k = 0; k < P.COLONIES; k++) sizes.push(B.complexSize(b.random(), b.random()));
    const [m, s] = C.BEAVER_COMPLEX;
    if (Math.abs(mean(sizes) - m) > 0.1 || Math.abs(sd(sizes) - s) > 0.15) fail(`complexes of ${mean(sizes).toFixed(2)} +/- ${sd(sizes).toFixed(2)} dams, expected ${m} +/- ${s}`);
    if (Math.min(...sizes) < 1 || Math.max(...sizes) > C.BEAVER_COMPLEX_MAX) fail(`complex sizes run ${Math.min(...sizes)}-${Math.max(...sizes)}`);
    const heights = {};
    for (const kind of ['primary', 'secondary']) {
      const h = []; for (let k = 0; k < P.COLONIES; k++) h.push(B.height(kind, b.random(), b.random()));
      const target = (kind === 'primary' ? C.BEAVER_PRIMARY_HEIGHT_M : C.BEAVER_SECONDARY_HEIGHT_M)[0];
      if (Math.abs(mean(h) - target) > 0.05) fail(`${kind} dams average ${mean(h).toFixed(3)} m, expected about ${target} m`);
      if (Math.min(...h) < C.BEAVER_HEIGHT_RANGE_M[0] || Math.max(...h) > C.BEAVER_HEIGHT_RANGE_M[1]) fail(`${kind} heights outside ${C.BEAVER_HEIGHT_RANGE_M.join('-')} m`);
      heights[kind] = `${mean(h).toFixed(3)} +/- ${sd(h).toFixed(3)} m`;
    }
    return {
      stay: `${mStay.toFixed(3)} +/- ${se.toFixed(3)} years (expected ${want.toFixed(3)}), ${(firstYear * 100).toFixed(1)} % leave after one year, longest ${Math.max(...stays)}`,
      complex: `${mean(sizes).toFixed(2)} +/- ${sd(sizes).toFixed(2)} dams, ${Math.min(...sizes)}-${Math.max(...sizes)}`,
      heights,
    };
  }, { COLONIES, SIGMAS });
}
