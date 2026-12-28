"""Decision 150's runs with and without interception and FAO-56's soil law: the rule as code. Runs are
dev/analysis/subsurface-gauges.mjs with real rain, saved in out/gauge-runs/ as SITE-wuA-YEAR-ARM.json (years
with -year for a whole one). Stage A: every arm at 512.

The dry level is held back (decision 151): no command here prints it, and DRY_LEVEL_HELD must be lifted by hand
once Brad has answered.

Usage: .venv/Scripts/python tools/gauge_arms.py plan       the runs, one a line: label|minutes expected|GAUGE_RUN
       .venv/Scripts/python tools/gauge_arms.py sizes      point 3, from the runs' own books: no flow is read
       .venv/Scripts/python tools/gauge_arms.py compare    points 4 and 5: winter flow, whole-year evaporation, k and b
"""
import json
import sys

import numpy as np

import gauge_balance
import gauge_fit
import gauge_score

GRID = 512
DRY_LEVEL_HELD = True
RUNS = gauge_fit.RUNS
ARMS = {"start": {"interception": False, "soilLaw": "bucket"}, "interception": {"interception": True, "soilLaw": "bucket"},
        "both": {"interception": True, "soilLaw": "fao"}}
COPY = {"start": "today", "interception": "interception", "both": "both"}   # gauge_balance's names, for the soil's water at the start
DECIDE = ("02031500", "01662500")                       # NF Moormans and Rush River; White Oak Run is reported only
LOSS_MM = {"01628060": 702, "02031500": 589, "01662500": 624}   # long-term rain less flow a year (decision 136)
MINUTES_A_DAY = 26.3 / 193                              # White Oak Run at 512, decision 136's runs
BELOW_MM = 40                                           # mm a winter an arm may end below the gauge
CANOPY_MM, LITTER_MM, LITTER_YEAR = (24, 41), (9, 28), (0.02, 0.05)
CLAIM_MM = {"interception": 20, "both": 40}             # most an arm may close of White Oak Run's gap, mm a winter


def label(site, year, arm, whole=False):
    return f"wuA-{year}{'-year' if whole else ''}-{arm}"


def cases(site):
    return [(y, False) for y in gauge_fit.SITES[site][4]] + [(gauge_balance.WHOLE[site], True)]


def load(site, year, arm, whole=False):
    r = json.loads((RUNS / f"{site}-{label(site, year, arm, whole)}.json").read_text(encoding="utf-8"))
    want = f"{site}-{year}{'-year' if whole else ''}.json"
    if r["rain"]["file"] != want or r["grid"] != GRID or r["waterUse"] != ARMS[arm] or r["groundwaterZone"]:
        raise ValueError(f"{site} {year} {arm}: run with {r['rain']['file']}, grid {r['grid']}, {r['waterUse']}, zone {r['groundwaterZone']}")
    return r


def books(r):
    a, b = r["books"]
    d = {k: b[k] - a[k] for k in a if k != "day"}
    d["plants"] = d["soilEt"] + d["leafDried"] + d["litterDried"]
    return d


def plan():
    for site in ("01628060",) + DECIDE:
        cl, pet = gauge_balance.climate(site)
        for arm, use in ARMS.items():
            law, intercept = next((l, i) for a, l, i in gauge_balance.ARMS if a == COPY[arm])
            begin = gauge_balance.starts(cl, pet, law, intercept, [y for y, _ in cases(site)])
            for year, whole in cases(site):
                days = 193 if not whole else 377
                run = {"site": site, "label": label(site, year, arm, whole), "rain": f"{site}-{year}{'-year' if whole else ''}.json", "form": "power", "mp": 0.1,
                       "groundwater": False, "grid": GRID, **use, "bucketMm": begin[year]}
                print(f"{site}-{run['label']}|{days * MINUTES_A_DAY:.0f}|{json.dumps(run)}")


def have(site, arm):
    try:
        return [load(site, y, arm, w) for y, w in cases(site)]
    except FileNotFoundError as e:
        print(f"{gauge_fit.SITES[site][0]}, {arm}: not all run yet ({e.filename.split('gauge-runs')[-1][1:]})")
        return None


def sizes():
    bad = []
    for site in gauge_fit.SITES:
        if site not in LOSS_MM:
            continue
        for arm in ARMS:
            runs = have(site, arm)
            if not runs:
                continue
            name, b = f"{gauge_fit.SITES[site][0]}, {arm}", [books(r) for r in runs]
            w = {k: float(np.mean([x[k] for x in b[:-1]])) for k in b[0]}
            y, demand = b[-1], [r["hamonMm"] * r["kcMean"] for r in runs]
            print(f"{name}: a winter: leaves {w['leafDried']:.1f}, litter {w['litterDried']:.1f}, soil {w['soilEt']:.1f}, open water {w['evaporated']:.1f}, demand {np.mean(demand[:-1]):.1f} mm"
                  f" | the year: rain {y['rain']:.0f}, leaves {y['leafDried']:.1f}, litter {y['litterDried']:.1f} ({100 * y['litterDried'] / y['rain']:.1f} % of the rain), soil {y['soilEt']:.1f}, open water {y['evaporated']:.1f}, demand {demand[-1]:.1f}")
            if ARMS[arm]["interception"]:
                if not CANOPY_MM[0] <= w["leafDried"] <= CANOPY_MM[1]:
                    bad.append(f"{name}: leaves {w['leafDried']:.1f} mm a winter, outside {CANOPY_MM}")
                if not LITTER_MM[0] <= w["litterDried"] <= LITTER_MM[1]:
                    bad.append(f"{name}: litter {w['litterDried']:.1f} mm a winter, outside {LITTER_MM}")
                if not LITTER_YEAR[0] <= y["litterDried"] / y["rain"] <= LITTER_YEAR[1]:
                    bad.append(f"{name}: litter {100 * y['litterDried'] / y['rain']:.1f} % of the year's rain, outside 2-5 %")
            for r, x, d in zip(runs, b, demand):
                if x["plants"] > d * 1.001:
                    bad.append(f"{name}, {r['rain']['file']}: plants, leaves and litter {x['plants']:.1f} mm over the demand {d:.1f}")
    print("SIZE CHECK FAILS:\n  " + "\n  ".join(bad) if bad else "the size check holds for every arm run")
    return bad


def compare():
    if sizes():
        raise SystemExit("point 3 failed: no flow is compared")
    print()
    verdict = {arm: {} for arm in ARMS if arm != "start"}
    for site in LOSS_MM:
        name, *_, years = gauge_fit.SITES[site]
        recs = gauge_fit.pooled(site, years, lambda y: gauge_fit.gauge_flow(site, y))
        g, tol = gauge_score.score(recs), gauge_fit.tolerance(recs)
        own = float(np.mean([sum(gauge_fit.gauge_flow(site, y)) for y in years]))
        print(f"{name}: gauge {own:.0f} mm a winter, k {g['k']:.4f} (tolerance {tol['k']:.4f}), b {g['b']:.3f} ({tol['b']:.3f}); long-term rain less flow {LOSS_MM[site]} mm a year")
        got = {}
        for arm in ARMS:
            runs = have(site, arm)
            if not runs:
                continue
            flows = {y: gauge_fit.model_flow(site, y, label(site, y, arm)) for y in years}
            s = gauge_score.score([r for y in years for r in gauge_score.recessions(flows[y])])
            year = books(runs[-1])
            got[arm] = {"flow": float(np.mean([sum(q) for q in flows.values()])) - own, "loss": year["plants"] + year["evaporated"] - LOSS_MM[site], "k": s["k"] - g["k"], "b": s["b"] - g["b"]}
            each = ", ".join(f"{y} {sum(flows[y]) - sum(gauge_fit.gauge_flow(site, y)):+.0f}" for y in years)
            v = got[arm]
            print(f"  {arm:<13} winter flow {v['flow']:+.0f} mm ({100 * v['flow'] / own:+.0f} %; {each}) | year's evaporation {v['loss']:+.0f} | k {v['k']:+.4f} b {v['b']:+.3f} [{s['recessions']}/{s['pairs']}]")
        for arm in verdict:
            if arm not in got or "start" not in got:
                continue
            a, o = got[arm], got["start"]
            tests = {"winter flow nearer": abs(a["flow"]) < abs(o["flow"]) and a["flow"] >= -BELOW_MM, "year's evaporation nearer": abs(a["loss"]) < abs(o["loss"]),
                     "k no further": abs(a["k"]) - abs(o["k"]) <= tol["k"], "b no further": abs(a["b"]) - abs(o["b"]) <= tol["b"]}
            fails = [n for n, ok in tests.items() if not ok]
            if site in DECIDE:
                verdict[arm][site] = not fails
                print(f"  {arm}: {'better' if not fails else 'not better: fails ' + ', '.join(fails)}")
            else:
                closed = o["flow"] - a["flow"]
                print(f"  {arm}: closes {closed:.0f} mm a winter of the gap; at most {CLAIM_MM[arm]} may be claimed" + (": MORE THAN IT MAY, trace it" if closed > CLAIM_MM[arm] else "") + f"; would {'pass' if not fails else 'fail ' + ', '.join(fails)} (does not decide)")
    for arm, v in verdict.items():
        if len(v) == len(DECIDE):
            print(f"{arm}: " + ("BETTER on both" if all(v.values()) else "NOT BETTER on either" if not any(v.values()) else "not settled, better on one only: to Brad"))
    if DRY_LEVEL_HELD:
        print("the dry level is held back (decision 151)")


if __name__ == "__main__":
    if sys.argv[1:] not in (["plan"], ["sizes"], ["compare"]):
        raise SystemExit(__doc__)
    {"plan": plan, "sizes": sizes, "compare": compare}[sys.argv[1]]()
