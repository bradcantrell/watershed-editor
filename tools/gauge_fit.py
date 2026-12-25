"""The groundwater zone's refit (decision 136): the rule, as code. White Oak Run picks mgw and C; the other
basins only test the pick. Model runs are dev/analysis/subsurface-gauges.mjs with real rain
(out/gauge-rain/, tools/gauge_rain.py), saved in out/gauge-runs/; gauge and model are scored by
tools/gauge_score.py on the same calendar days.

Usage: .venv/Scripts/python tools/gauge_fit.py noise          the spread of the model's own scores under harmless changes
       .venv/Scripts/python tools/gauge_fit.py plan           the grid's runs, one a line, for the run script
       .venv/Scripts/python tools/gauge_fit.py grid           stage 1: GRID_WINTER, eligible points ranked, those carried on
       .venv/Scripts/python tools/gauge_fit.py pick           stage 2: the carried points on all of White Oak Run's winters
       .venv/Scripts/python tools/gauge_fit.py onoff          today's zone against none on White Oak Run's three winters pooled (decision 136, no fitting)
       .venv/Scripts/python tools/gauge_fit.py test SITE      the pick on another basin, zone on and off (PICK must be committed)
"""
import datetime as dt
import json
import math
import subprocess
import sys

import numpy as np

import gauge_rain
import gauge_score
import gauge_targets

ROOT = gauge_targets.ROOT
RUNS = ROOT / "out" / "gauge-runs"
FIT_SITE = "01628060"
FRESH_SITE = "01630700"             # Gooney Run: no flow of it is read before the pick is committed
# name, drainage area (km^2, USGS), the daily record used, and the winters: the three nearest the median Nov-Apr rain
# (tools/gauge_rain.py seasons) that have an hourly station, nearest first
SITES = {
    "01628060": ("White Oak Run", 5.05, "1979-10-01", "1996-09-30", (1992, 1991, 1986)),
    "02031500": ("NF Moormans", 29.0, "1951-10-01", "1963-09-30", (1960, 1963, 1957)),
    "01662500": ("Rush River", 37.8, "1953-10-01", "1977-09-30", (1954, 1974, 1960)),
    "01630700": ("Gooney Run", 53.1, "2002-10-01", "2009-09-30", (2008, 2007, 2006)),   # 2005 and 2004 are nearer than 2006 but have no hourly station
}
GRID_WINTER = 1991                  # the grid's winter: of White Oak Run's three the best known at the gauge and the nearest hourly station
GRID_M_MM = (6, 10, 15, 25, 40)     # mm, mgw; decision 127's
GRID_C_PER_H = (0.005, 0.015, 0.03, 0.06, 0.12)   # 1/h, C; decision 127's
TODAY = (6, 0.015)                  # the values shipped since decision 127; run on all winters whatever its rank
CARRY = 5                           # points carried from the grid to the other winters, and any tied with the last of them; chosen
SE_TIMES = 2                        # tolerance in standard errors; chosen: about 95 %
MEASURES = ("k", "b", "m", "dry")
NOISE_RUNS = ("base", "batch60", "rain-2", "rain+2", "late6")   # rr-1991-*: as it is; the bucket and the layer every 60 s, not 100; the rain 2 h earlier, later; the start 6 h later
NOISE = {"k": 0.00053, "b": 0.069, "m": 0.0037, "dry": 0.016}   # sd of the model's own k, b, m (mm), dry level (mm/day) over NOISE_RUNS; from `noise`
PICK = None                         # (mgw mm, C 1/h) once picked
SNOW_MM, SNOW_MEAN_C, SNOW_DAYS_BEFORE = 1.0, 1.0, 10   # the second look without snow: a day of this much rain or more, colder than this; none in the recession or so many days before its first scored day; chosen


def winter(site, year):
    return gauge_rain.season_days(year)


def gauge_flow(site, year):
    if site == FRESH_SITE:
        committed_pick()
    _, area, a, z, _ = SITES[site]
    d, cfs = gauge_targets.daily(site, a, z)
    q = dict(zip(d.astype("datetime64[D]").astype(object), cfs * gauge_targets.CFS_TO_M3S * 86400 / (area * 1e6) * 1000))
    return [q.get(x, math.nan) for x in winter(site, year)]


def model_flow(site, year, label):
    f = RUNS / f"{site}-{label}.json"
    r = json.loads(f.read_text(encoding="utf-8"))
    if r["rain"]["file"] != f"{site}-{year}.json":
        raise ValueError(f"{f.name} was run with {r['rain']['file']}, not the winter {year}")
    first, days = dt.date.fromisoformat(r["rain"]["firstDay"]), winter(site, year)
    q = r["dailyMmPerDay"][(days[0] - first).days:]
    if len(q) != len(days) or not all(v is not None and v >= 0 for v in q):
        raise ValueError(f"{f.name}: {len(q)} days for {len(days)}, or a day without a flow")
    return q


def snowy(site, year):
    cl = gauge_rain.Climate(site)
    cl.season(year)
    return [cl.days[d][0] >= SNOW_MM and sum(cl.days[d][1:]) / 2 < SNOW_MEAN_C for d in winter(site, year)]


def pooled(site, years, flow, no_snow=False):
    return [r for y in years for r in gauge_score.recessions(flow(y), snowy(site, y) if no_snow else None, SNOW_DAYS_BEFORE)]


def score(recs):
    try:
        return gauge_score.score(recs)
    except ValueError:   # under MIN_PAIRS pairs of days: no score, so not eligible
        return None


def tolerance(recs):
    se = gauge_score.uncertainty(recs)
    if NOISE is None:
        raise SystemExit("NOISE is not set: run `noise` first")
    return {n: SE_TIMES * math.hypot(se[n], NOISE[n]) for n in MEASURES}


def eligible(s, g, tol):
    return s is not None and all(abs(s[n] - g[n]) <= tol[n] for n in ("b", "dry"))


def text(s, g=None):
    if s is None:
        return "no score"
    f = {"k": ".4f", "b": ".3f", "m": ".2f", "dry": ".3f"}
    return " ".join(f"{n} {s[n]:{f[n]}}" + (f" ({s[n] - g[n]:+{f[n]}})" if g else "") for n in MEASURES) + f"  [{s['recessions']}/{s['pairs']}]"


def label(point, year):
    return f"fit-{year}-" + ("off" if point is None else f"m{point[0]}-c{point[1]}")


def committed_pick():
    if PICK is None:
        raise SystemExit("no pick yet: Gooney Run's flows and the tests stay unread")
    if subprocess.run(["git", "diff", "--quiet", "HEAD", "--", "tools/gauge_fit.py"], cwd=ROOT).returncode:
        raise SystemExit("the pick is not committed: Gooney Run's flows and the tests stay unread")
    return PICK


def noise():
    q = {n: model_flow(FIT_SITE, GRID_WINTER, f"rr-{GRID_WINTER}-{n}") for n in ("repeat",) + NOISE_RUNS}
    s = {n: gauge_score.score(gauge_score.recessions(v)) for n, v in q.items()}
    print("repeat against base, largest difference of a day:", f"{max(abs(a - b) / b for a, b in zip(q['repeat'], q['base'])):.2e} of it")
    for n in ("repeat",) + NOISE_RUNS[1:]:
        print(f"{n} less base: " + " ".join(f"{k} {s[n][k] - s['base'][k]:+.4f}" for k in MEASURES), "recessions", s[n]["recessions"] - s["base"]["recessions"], "pairs", s[n]["pairs"] - s["base"]["pairs"])
    print("NOISE =", {k: float(f"{np.std([s[n][k] for n in NOISE_RUNS], ddof=1):.2g}") for k in MEASURES})


def grid(quiet=False):
    """Stage 1: (points carried on, eligible first by rank)."""
    recs = pooled(FIT_SITE, (GRID_WINTER,), lambda y: gauge_flow(FIT_SITE, y))
    g, tol = score(recs), tolerance(recs)
    rows = {(m, c): score(pooled(FIT_SITE, (GRID_WINTER,), lambda y, p=(m, c): model_flow(FIT_SITE, y, label(p, y)))) for m in GRID_M_MM for c in GRID_C_PER_H}
    ok = sorted((p for p, s in rows.items() if eligible(s, g, tol)), key=lambda p: abs(rows[p]["k"] - g["k"]))
    carry = ok[:CARRY]
    carry += [p for p in ok[CARRY:] if abs(rows[p]["k"] - g["k"]) - abs(rows[carry[-1]]["k"] - g["k"]) <= NOISE["k"]]
    if not quiet:
        print(f"White Oak Run, winter {GRID_WINTER}: gauge {text(g)}\n  tolerance", {n: round(v, 4) for n, v in tol.items()})
        for p, s in rows.items():
            print(f"  mgw {p[0]:>2} mm C {p[1]:<5} {text(s, g)} {'eligible, rank ' + str(ok.index(p) + 1) if p in ok else ''}{' carried' if p in carry else ''}")
        print("carried on:", carry or "NONE ELIGIBLE: no pick")
        print(f"today's {TODAY} is run on the other winters too" + ("" if TODAY in carry else ", for comparison only: it cannot be picked"))
    return carry


def edge(p):
    return p[0] in (GRID_M_MM[0], GRID_M_MM[-1]) or p[1] in (GRID_C_PER_H[0], GRID_C_PER_H[-1])


def pick():
    carry, years = grid(quiet=True), SITES[FIT_SITE][4]
    recs = pooled(FIT_SITE, years, lambda y: gauge_flow(FIT_SITE, y))
    g, tol = score(recs), tolerance(recs)
    print(f"White Oak Run, winters {years} pooled: gauge {text(g)}\n  tolerance", {n: round(v, 4) for n, v in tol.items()})
    rows = {p: score(pooled(FIT_SITE, years, lambda y, p=p: model_flow(FIT_SITE, y, label(p, y)))) for p in dict.fromkeys(carry + [TODAY])}
    ok = [p for p in carry if eligible(rows[p], g, tol)]
    for p, s in rows.items():
        print(f"  mgw {p[0]:>2} mm C {p[1]:<5} {text(s, g)} {'eligible' if p in ok else 'not eligible' if p in carry else 'comparison only'}")
    if not ok:
        print("NONE ELIGIBLE: no pick")
        return
    miss = {p: abs(rows[p]["k"] - g["k"]) for p in ok}
    tied = [p for p in ok if miss[p] - min(miss.values()) <= NOISE["k"]]
    best = min(tied, key=lambda p: abs(math.log(rows[p]["m"] / g["m"])) if rows[p]["m"] > 0 else math.inf)
    print(f"PICK {best}; within the model's noise on k: {tied}" + ("; ON THE GRID'S EDGE" if edge(best) else ""))
    if best == TODAY:
        print("TODAY'S VALUES WIN")
    elif rows[TODAY] and miss[best] >= abs(rows[TODAY]["k"] - g["k"]):
        print("THE PICK IS NOT NEARER THE GAUGE ON k THAN TODAY'S VALUES")
    print("without snow: gauge", text(gs := score(pooled(FIT_SITE, years, lambda y: gauge_flow(FIT_SITE, y), True))))
    for p in rows:
        s = score(pooled(FIT_SITE, years, lambda y, p=p: model_flow(FIT_SITE, y, label(p, y)), True))
        print(f"  {p} {text(s, gs)}")


def onoff():
    """Decision 136's reading of the zone on (TODAY) and off, written down before 1992 and 1986 were run."""
    years = SITES[FIT_SITE][4]
    flows = {"on": lambda y: model_flow(FIT_SITE, y, label(TODAY, y)), "off": lambda y: model_flow(FIT_SITE, y, label(None, y))}
    for ys in (years,) + tuple((y,) for y in years):
        recs = pooled(FIT_SITE, ys, lambda y: gauge_flow(FIT_SITE, y))
        g, tol = score(recs), tolerance(recs)
        s = {n: score(pooled(FIT_SITE, ys, f)) for n, f in flows.items()}
        water = {n: sum(sum(f(y)) for y in ys) for n, f in flows.items()}
        own = sum(sum(gauge_flow(FIT_SITE, y)) for y in ys)
        print(f"White Oak Run, {'winters ' + str(ys) + ' pooled' if len(ys) > 1 else 'winter ' + str(ys[0]) + ' alone, for the scatter only'}: gauge {text(g)}, flow {own:.0f} mm")
        for n in s:
            print(f"  zone {n:<3} {text(s[n], g)}, flow {water[n]:.0f} mm ({100 * (water[n] / own - 1):+.0f} %)" + ("" if s[n] is None else "; outside the tolerance on " + (", ".join(k for k in MEASURES if abs(s[n][k] - g[k]) > tol[k]) or "nothing")))
        if None in s.values():
            print("  a run has no score: no reading")
            continue
        away = {n: {k: abs(s[n][k] - g[k]) for k in MEASURES} for n in s}
        print("  tolerance", {k: round(v, 4) for k, v in tol.items()}, "| nearer:", {k: "no difference" if abs(away["on"][k] - away["off"][k]) <= SE_TIMES * NOISE[k] else min(away, key=lambda n: away[n][k]) for k in MEASURES})


def test(site):
    p, (name, *_, years) = committed_pick(), SITES[site]
    recs = pooled(site, years, lambda y: gauge_flow(site, y))
    g, tol = score(recs), tolerance(recs)
    print(f"{name}, winters {years} pooled ({'fresh' if site == FRESH_SITE else 'already seen'}): gauge {text(g)}\n  tolerance", {n: round(v, 4) for n, v in tol.items()})
    on, off = (score(pooled(site, years, lambda y: model_flow(site, y, label(x, y)))) for x in (p, None))
    print(f"  zone on  {text(on, g)}\n  zone off {text(off, g)}")
    if on is None or off is None:
        raise SystemExit("a run has no score: the test cannot be made")
    away = {n: abs(on[n] - g[n]) - abs(off[n] - g[n]) for n in MEASURES}
    ok = {"dry": away["dry"] < 0, "b": away["b"] <= tol["b"], "k": away["k"] <= tol["k"]}
    print("  further from the gauge with the zone (negative: nearer):", {n: round(v, 4) for n, v in away.items()})
    print("  " + ("passes" if all(ok.values()) else f"fails on {[n for n, v in ok.items() if not v]}") + "; a loose test: a pass is not proof of a fit")
    gs, a, b = (score(pooled(site, years, f, True)) for f in (lambda y: gauge_flow(site, y), lambda y: model_flow(site, y, label(p, y)), lambda y: model_flow(site, y, label(None, y))))
    print(f"  without snow: gauge {text(gs)}; on {text(a, gs)}; off {text(b, gs)}")


if __name__ == "__main__":
    a = sys.argv[1:]
    if a == ["noise"]:
        noise()
    elif a == ["plan"]:
        for m in GRID_M_MM:
            for c in GRID_C_PER_H:
                print(f'{FIT_SITE}|{GRID_WINTER}|{label((m, c), GRID_WINTER)}|,"gwM":{m / 1000},"gwCPerH":{c}')
    elif a == ["grid"]:
        grid()
    elif a == ["pick"]:
        pick()
    elif a == ["onoff"]:
        onoff()
    elif len(a) == 2 and a[0] == "test" and a[1] in SITES and a[1] != FIT_SITE:
        test(a[1])
    else:
        raise SystemExit(__doc__)
