"""A USGS gauge's dormant-season recession targets, as the gauge runs score them (decisions 81, 82,
107; dev/analysis/subsurface-gauges.mjs computes the same on the model's daily flows):

- recessions: Nov-Apr runs of falling daily mean discharge, at least MIN_FALLING_DAYS long, the first
  SKIP_DAYS days after the peak left out (quickflow);
- k: the median daily ratio q(t+1) / q(t) on those days;
- b: -dq/dt ~ q^b (Brutsaert and Nieber 1977), one log-log least-squares fit over all those days' pairs;
- m: TOPMODEL's m, 1 / the slope of 1/q against t (q in m/day), the median over the recessions;
- BFI: Eckhardt's (2005) two-parameter filter, BFImax 0.8, alpha the gauge's own k and 0.98, on the
  whole record;
- dry level: the median daily flow (mm/day) on those recession days.

Daily values are fetched once from USGS NWIS (waterservices.usgs.gov, parameter 00060, mean) into
data/raw/ (not tracked).

Usage: .venv/Scripts/python -I tools/gauge_targets.py SITE AREA_KM2 START END
  e.g. tools/gauge_targets.py 01628060 5.05 1979-10-01 1996-09-30
"""
import sys
from pathlib import Path

import numpy as np
import requests

ROOT = Path(__file__).resolve().parents[1]
RAW = ROOT / "data" / "raw"
NWIS = "https://waterservices.usgs.gov/nwis/dv/"
CFS_TO_M3S = 0.028316846592     # m^3/s per ft^3/s (exact)
DORMANT_MONTHS = {11, 12, 1, 2, 3, 4}   # Nov-Apr: evapotranspiration small (decision 81)
MIN_FALLING_DAYS = 3            # days; as decision 107's "3 or more days falling"
SKIP_DAYS = 3                   # days after the peak left out; chosen: of 0-3 with runs of 3-6 days, the one that gives
                                # decisions 107/119's dry levels on both gauges (0.78, 1.27 mm/day; 131 recessions on White Oak Run against 127)
BFI_MAX = 0.8                   # Eckhardt 2005, perennial streams on porous aquifers


def daily(site, start, end):
    RAW.mkdir(parents=True, exist_ok=True)
    f = RAW / f"nwis-dv-{site}-{start}-{end}.rdb"
    if not f.exists():
        r = requests.get(NWIS, params={"format": "rdb", "sites": site, "parameterCd": "00060", "statCd": "00003",
                                       "startDT": start, "endDT": end}, timeout=300)
        r.raise_for_status()
        f.write_text(r.text)
    dates, q = [], []
    for line in f.read_text().splitlines():
        if not line.startswith("USGS"):
            continue
        p = line.split("\t")
        try:
            v = float(p[3])
        except ValueError:
            v = np.nan   # ice, equipment: a gap
        dates.append(np.datetime64(p[2])); q.append(v)
    if not dates:
        raise SystemExit(f"{site}: no daily values in {f}")
    d = np.array(dates)
    # Gaps break the recessions: one value per calendar day, NaN where missing.
    full = np.arange(d[0], d[-1] + np.timedelta64(1, "D"))
    out = np.full(len(full), np.nan); out[(d - d[0]).astype(int)] = q
    return full, out


def targets(site, area_km2, start, end):
    days, cfs = daily(site, start, end)
    q = cfs * CFS_TO_M3S * 86400 / (area_km2 * 1e6) * 1000   # mm/day
    month = days.astype("datetime64[M]").astype(int) % 12 + 1
    runs, cur = [], []
    for t in range(1, len(q)):
        falling = np.isfinite(q[t]) and np.isfinite(q[t - 1]) and 0 < q[t] < q[t - 1] and month[t] in DORMANT_MONTHS
        if falling:
            cur.append(t)
        else:
            if len(cur) >= MIN_FALLING_DAYS:
                runs.append(cur)
            cur = []
    ks, X, Y, ms, level = [], [], [], [], []
    for r in runs:
        r = r[SKIP_DAYS:]
        if len(r) < 2:
            continue
        for t in r[1:]:
            ks.append(q[t] / q[t - 1])
            q0, q1 = q[t - 1] / 1000, q[t] / 1000
            X.append(np.log((q0 + q1) / 2)); Y.append(np.log(q0 - q1))
        level.extend(q[t] for t in r)
        if len(r) >= 3:
            tt = np.array(r, float); iq = 1 / (q[r] / 1000)
            s = np.polyfit(tt, iq, 1)[0]
            if s > 0:
                ms.append(1 / s * 1000)
    k = float(np.median(ks))
    b = float(np.polyfit(X, Y, 1)[0])
    ok = np.isfinite(q)

    def bfi(a):
        x = q[ok]; bf = x[0] * BFI_MAX; sb, sq = bf, x[0]
        for v in x[1:]:
            bf = min(((1 - BFI_MAX) * a * bf + (1 - a) * BFI_MAX * v) / (1 - a * BFI_MAX), v); sb += bf; sq += v
        return sb / sq
    ms = np.array(ms)
    return {
        "site": site, "period": f"{start}..{end}", "days": int(ok.sum()), "gaps": int((~ok).sum()), "recessions": len(runs),
        "k": round(k, 3), "kDays": len(ks), "b": round(b, 2),
        "m_mm": round(float(np.median(ms)), 1), "m_IQR_mm": [round(float(np.percentile(ms, 25)), 1), round(float(np.percentile(ms, 75)), 1)], "mRuns": len(ms),
        "bfi_alphaK": round(float(bfi(k)), 2), "bfi_alpha098": round(float(bfi(0.98)), 2),
        "dryLevel_mmPerDay": round(float(np.median(level)), 2), "mean_mmPerDay": round(float(np.nanmean(q)), 2),
    }


if __name__ == "__main__":
    if len(sys.argv) != 5:
        raise SystemExit(__doc__)
    print(targets(sys.argv[1], float(sys.argv[2]), sys.argv[3], sys.argv[4]))
