"""One score for a gauge and for a model run of the same winter (dev/analysis/subsurface-gauges.mjs with
real rain): both as daily mean flows on the same calendar days, both through this one function, with
tools/gauge_targets.py's method:

- recessions: runs of falling daily mean flow, November to April, at least MIN_FALLING_DAYS long, the
  first SKIP_DAYS after the peak left out, at least two days left; the gauge's and the model's own;
- k: the median daily ratio q(t+1) / q(t); b: one log-log fit of -dq/dt against q over all pairs;
- m: the median over recessions of three days or more of 1 / the slope of 1/q against t;
- dry level: the median daily flow (mm/day) on those days.

Several winters are pooled: their recessions together, not their scores averaged. The gauge's own
uncertainty is a bootstrap over its recessions (DRAWS draws, half the 16th to 84th percentile span).
"""
import numpy as np

from gauge_targets import MIN_FALLING_DAYS, SKIP_DAYS

DRAWS = 4000      # bootstrap draws; chosen
MIN_PAIRS = 10    # pairs of days needed for a score; chosen: a line through fewer says little


def recessions(q, bad=None, before=0):
    """The recession flows (mm/day, float array per recession) in one winter's daily flows; with `bad`, one
    truth value a day, not those with a bad day among their scored days or the `before` days ahead of them."""
    q = np.asarray(q, float)
    out, cur = [], []
    for t in range(1, len(q) + 1):
        if t < len(q) and np.isfinite(q[t]) and np.isfinite(q[t - 1]) and 0 < q[t] < q[t - 1]:
            cur.append(t)
            continue
        if len(cur) >= MIN_FALLING_DAYS and len(cur) - SKIP_DAYS >= 2:
            days = cur[SKIP_DAYS:]
            if bad is None or not any(bad[max(0, days[0] - before):days[-1] + 1]):
                out.append(q[days])
        cur = []
    return out


def score(recs):
    pairs = sum(len(r) - 1 for r in recs)
    if pairs < MIN_PAIRS:
        raise ValueError(f"only {pairs} pairs of recession days: no score")
    ratio = np.concatenate([r[1:] / r[:-1] for r in recs])
    x = np.concatenate([np.log((r[1:] + r[:-1]) / 2000) for r in recs])
    y = np.concatenate([np.log((r[:-1] - r[1:]) / 1000) for r in recs])
    ms = [1000 / s for r in recs if len(r) >= 3 for s in [np.polyfit(np.arange(len(r)), 1000 / r, 1)[0]] if s > 0]
    return {"k": float(np.median(ratio)), "b": float(np.polyfit(x, y, 1)[0]),
            "m": float(np.median(ms)) if ms else float("nan"),
            "dry": float(np.median(np.concatenate(recs))), "recessions": len(recs), "pairs": pairs}


def uncertainty(recs, seed=1):
    rng = np.random.default_rng(seed)
    got = []
    for _ in range(DRAWS):
        s = [recs[i] for i in rng.integers(0, len(recs), len(recs))]
        if sum(len(r) - 1 for r in s) >= MIN_PAIRS:
            got.append([score(s)[n] for n in ("k", "b", "m", "dry")])
    lo, hi = np.nanpercentile(np.array(got), [16, 84], axis=0)
    return dict(zip(("k", "b", "m", "dry"), ((hi - lo) / 2).tolist()))
