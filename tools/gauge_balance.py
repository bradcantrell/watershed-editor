"""What interception and the soil's law of evapotranspiration can be worth on the three gauges' basins, from
rain and temperature alone (decision 150). A daily copy of the page's plants' bucket (model/ecology.js) under
full forest: it gives sizes to expect and the soil's water at the start of a run; it does not replace the model.

- Demand: Hamon by month (tools/gauge_rain.py). The wet canopy takes from it first, then the litter, then the
  soil, so the three never take more than Hamon.
- Canopy: Helvey and Patric 1965 (abstract; eastern hardwoods, inches a storm, a day of rain taken as a storm):
  winter throughfall 0.914 P - 0.015 and stemflow 0.062 P - 0.005, summer 0.901 P - 0.031 and 0.041 P - 0.005.
- Litter: Helvey 1964 (USFS Research Paper SE-8, read in full; read off figures 2-4).
- The soil's law: `page` ET falls in proportion to the bucket's water over its whole size (today); `fao` none
  below the demand until the share P_FREE of the water held at field capacity is used (FAO-56 eq. 84).

Usage: .venv/Scripts/python tools/gauge_balance.py sizes    (means over every year and winter of the records)
       .venv/Scripts/python tools/gauge_balance.py start    (the bucket's water when each winter's run starts)
       .venv/Scripts/python tools/gauge_balance.py rain     (nClimGrid against the rain measured in White Oak Run)
"""
import datetime as dt
import math
import sys

import numpy as np

from gauge_rain import SPIN_DAYS, Climate, day_length_h, hamon_mm

SITES = {"01628060": ("White Oak Run", 1979, 1996, (1992, 1991, 1986)),   # record's first and last year; decision 136's winters
         "02031500": ("NF Moormans", 1951, 1963, (1960, 1963, 1957)),
         "01662500": ("Rush River", 1953, 1977, (1954, 1974, 1960))}
BUCKET_MM, FIELD_MM = 200.0, 140.0                     # ECO_BUCKET_M; times ECO_FIELD_CAPACITY
DRAIN_DAYS = 0.5                                       # days for water above field capacity to drain; chosen (it hardly moves the sizes)
CANOPY = {"winter": (0.508, 0.024), "summer": (0.914, 0.058)}   # mm held a storm and the share lost besides; Helvey and Patric 1965
LITTER_KG_M2 = {"winter": 0.76, "summer": 0.61}        # dry weight: 3.4 and 2.7 short tons an acre, 1962; Helvey 1964 fig. 2
LITTER_HELD = 1.75                                     # kg of water a kg of litter gives up after a soaking: 215 % less 40 %; Helvey 1964
LITTER_FILL_MM = 4.5                                   # mm of rain on the litter that fills 63 % of its room; fitted by eye to fig. 4
LITTER_DRY_DAYS = {"winter": 1.3, "summer": 3.5}       # days to dry by 63 %; fitted by eye to fig. 3
WHOLE = {"01628060": 1983, "02031500": 1962, "01662500": 1967}   # the whole years of decision 150, November to October, by the year they end
P_FREE = 0.7                                           # FAO-56 table 22, conifers (it lists no broadleaved forest); also its value for deep roots at low demand
COLD = (11, 12, 1, 2, 3, 4)
IN_BASIN_IN = {1980: (43.4, 0.62), 1981: (33.8, 13.4 / 33.8), 1982: (43.4, 0.48)}   # inches, and the share from October to April, measured at several points in the basin; Lynch 1987, USGS WRI 87-4131, p. 61


def climate(site):
    _, y0, y1, _ = SITES[site]
    cl = Climate(site)
    for y in range(y0, y1 + 1):
        for m in range(1, 13):
            if (y0, 10) <= (y, m) <= (y1, 9):
                cl.month(y, m)
    lat, pet = float(cl.lat.mean()), {}
    for y, m in {(d.year, d.month) for d in cl.days}:
        days = [d for d in cl.days if (d.year, d.month) == (y, m)]
        pet[y, m] = float(hamon_mm(np.mean([sum(cl.days[d][1:]) / 2 for d in days]), np.mean([day_length_h(d, lat) for d in days])))
    return cl, pet


def balance(cl, pet, law, intercept):
    """({(water year, 'year' or 'winter'): [rain, Hamon, canopy, litter, soil, all]} in mm, {day: the bucket at its end})."""
    full = {"page": BUCKET_MM, "fao": (1 - P_FREE) * FIELD_MM}[law]
    w, canopy, litter, out, soil = FIELD_MM, 0.0, 0.0, {}, {}
    for d in sorted(cl.days):
        rain, demand, s = cl.days[d][0], pet[d.year, d.month], "winter" if d.month in COLD else "summer"
        ec = el = 0.0
        through = rain
        if intercept:
            held, share = CANOPY[s]
            caught = min(rain, max(held - canopy, 0) + share * rain)
            canopy, through = canopy + caught, rain - caught
            caught = min(through, max(LITTER_KG_M2[s] * LITTER_HELD - litter, 0) * (1 - math.exp(-through / LITTER_FILL_MM)))
            litter, through = litter + caught, through - caught
            ec = min(canopy, demand)
            el = min(litter * (1 - math.exp(-1 / LITTER_DRY_DAYS[s])), demand - ec)
            canopy, litter = canopy - ec, litter - el
        w += through
        es = min(w, (demand - ec - el) * min(w / full, 1))
        w -= es
        w = min(w, FIELD_MM + max(w - FIELD_MM, 0) * math.exp(-1 / DRAIN_DAYS))
        soil[d] = w
        for part in ("year",) + (("winter",) if s == "winter" else ()):
            out.setdefault((d.year + (d.month > 9), part), np.zeros(6)).__iadd__([rain, demand, ec, el, es, ec + el + es])
    return out, soil


ARMS = (("today", "page", False), ("interception", "page", True), ("both", "fao", True))


def sizes():
    for site, (name, y0, y1, winters) in SITES.items():
        cl, pet = climate(site)
        print(f"{name}, mm: rain, Hamon, canopy, litter, soil, all evapotranspiration")
        for arm, law, intercept in ARMS:
            got, _ = balance(cl, pet, law, intercept)
            for label, part, years in (("water years", "year", range(y0 + 1, y1 + 1)), ("winters", "winter", range(y0 + 1, y1 + 1)), (f"winters {winters}", "winter", winters)):
                print(f"  {arm:<13}{label:<28}", " ".join(f"{v:6.0f}" for v in np.mean([got[y, part] for y in years], 0)))


def starts(cl, pet, law, intercept, years):
    _, soil = balance(cl, pet, law, intercept)
    return {y: round(soil[dt.date(y - 1, 11, 1) - dt.timedelta(SPIN_DAYS + 1)], 1) for y in years}   # a day before the record is a KeyError


def start():
    for site, (name, _, _, winters) in SITES.items():
        cl, pet = climate(site)
        for arm, law, intercept in ARMS:
            print(f"{name}, {arm}: bucket at the start of the run, mm of {FIELD_MM:.0f} at field capacity", starts(cl, pet, law, intercept, winters + (WHOLE[site],)))


def rain():
    cl, _ = climate("01628060")
    tot = np.zeros(4)
    for y, (inches, share) in IN_BASIN_IN.items():
        days = [d for d in cl.days if d.year + (d.month > 9) == y]
        v = np.array([sum(cl.days[d][0] for d in days), inches * 25.4, sum(cl.days[d][0] for d in days if d.month > 9 or d.month < 5), share * inches * 25.4])
        tot += v
        print(f"water year {y}: nClimGrid {v[0]:.0f}, in the basin {v[1]:.0f} ({v[0] / v[1]:.2f}); October-April {v[2]:.0f}, {v[3]:.0f} ({v[2] / v[3]:.2f})")
    print(f"the three: {tot[0]:.0f}, {tot[1]:.0f} ({tot[0] / tot[1]:.2f}); October-April {tot[2]:.0f}, {tot[3]:.0f} ({tot[2] / tot[3]:.2f})")


if __name__ == "__main__":
    if sys.argv[1:] not in (["sizes"], ["start"], ["rain"]):
        raise SystemExit(__doc__)
    {"sizes": sizes, "start": start, "rain": rain}[sys.argv[1]]()
