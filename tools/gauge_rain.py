"""One winter's real rain and potential evapotranspiration for a gauge's basin, as
dev/analysis/subsurface-gauges.mjs takes them. Reads rain and temperature only, never a flow.

- Daily rain and temperature: NOAA nClimGrid-Daily v1.0.0 (1/24 degree, 1951 on; Durre et al. 2022,
  J. Atmos. Oceanic Technol. 39, doi:10.1175/JTECH-D-22-0024.1), the mean over the basin's cells
  weighted by the basin's area in each. Elevation is one of its predictors. Its day D is about the
  24 h ending early in the morning of D (their section 2: morning observers, 05-09 h).
- The season: November to April. All of a gauge record's seasons are ranked by how far their total
  is from the median; `seasons` prints the ranking and the runs use the two nearest
  that have an hourly station (next item).
- The hours: each day's total is spread over the 24 h from DAY_STARTS_H of the day before, by the
  shape at the nearest hourly station (NOAA COOP HPD v2, local standard time) with at least
  HOURLY_COVER of the season's hours. Where that station had no rain in those 24 h, evenly.
  So the model's days are the gauge's own, midnight to midnight.
- Snow is taken as rain on the day it fell.
- PET: Hamon 1961's equation as USGS Water-Supply Paper 1839-M gives it (p. M14-M15),
  0.55 D^2 P inches a day, D the day length over 12 h and P the saturated vapour density at the mean
  temperature in hundredths of g/m^3 (so 0.55 x 0.17 at 20 C); by month, on the month's mean
  temperature and day length, no evapotranspiration in a month below 0 C.

Usage: .venv/Scripts/python tools/gauge_rain.py fetch YYYYMM...              (the grid's months, resumable)
       .venv/Scripts/python tools/gauge_rain.py seasons SITE FIRST LAST     (seasons by the year they end in)
       .venv/Scripts/python tools/gauge_rain.py build SITE SEASON [year]    (writes out/gauge-rain/SITE-SEASON.json; with `year` to 31 October, SITE-SEASON-year.json)
"""
import calendar
import csv
import datetime as dt
import json
import math
import re
import sys
import time
from pathlib import Path

import netCDF4
import numpy as np
import requests
from rasterio.warp import transform

ROOT = Path(__file__).resolve().parents[1]
RAW = ROOT / "data" / "raw"
GRID = RAW / "nclimgrid-daily"
HPD = RAW / "hpd"
SCENES = ROOT / "out" / "gauge-scenes"
GRID_URL = "https://noaa-nclimgrid-daily-pds.s3.amazonaws.com/access/grids/{y}/ncdd-{y}{m:02d}-grd-scaled.nc"   # NOAA's own copy
HPD_URL = "https://www.ncei.noaa.gov/data/coop-hourly-precipitation/v2/"
AGENT = {"User-Agent": "watershed-diagnostic"}
TRIES, DEADLINE_S = 4, 300   # a download's tries, and the longest one may take
WINDOW = slice(321, 349), slice(1095, 1123)   # the grid's cells over 37.94-39.06 N, 79.06-77.94 W: the four gauges' basins
MONTHS = ((-1, 10), (-1, 11), (-1, 12), (0, 1), (0, 2), (0, 3), (0, 4))   # October for the spin-up
SPIN_DAYS = 12          # days of the real rain before 1 November, not scored; as decision 82's spin-up
DAY_STARTS_H = 8        # h local standard; a day of nClimGrid runs from this hour of the day before: the best fit of its cells
                        # to 24 h sums at Piedmont Research Station and Star Tannery, 1952-2009 (r 0.83-0.96; at midnight 0.61-0.75)
HOURLY_COVER = 0.95     # share of the season's hours the hourly station must have; chosen
HOURLY_MAX_KM = 120     # km; stations looked at; chosen
MM_PER_IN = 25.4
HAMON_C = 0.55          # in/day per hundredth of g/m^3; Hamon 1961 (WSP 1839-M, eq. 4)


def month_file(y, m):
    """The four basins' window of one month, kept; the whole country's file (about 60 MB) is not."""
    f = GRID / f"{y}{m:02d}.npz"
    if f.exists():
        return f
    GRID.mkdir(parents=True, exist_ok=True)
    whole = GRID / f"{y}{m:02d}.nc"
    for k in range(TRIES):
        try:
            t0, got = time.time(), 0
            with requests.get(GRID_URL.format(y=y, m=m), headers=AGENT, timeout=30, stream=True) as r, whole.open("wb") as o:
                r.raise_for_status()
                for part in r.iter_content(1 << 20):
                    got += o.write(part)
                    if time.time() - t0 > DEADLINE_S:
                        raise requests.Timeout(f"{got} bytes in {DEADLINE_S} s")
                if got != int(r.headers["Content-Length"]):
                    raise requests.ConnectionError(f"{got} of {r.headers['Content-Length']} bytes")
            break
        except requests.RequestException as e:
            print(f"nClimGrid {y}-{m:02d}, try {k + 1}: {e!r}", flush=True)
            if k == TRIES - 1:
                whole.unlink(missing_ok=True)
                raise
            time.sleep(20 * (k + 1))
    n, first = calendar.monthrange(y, m)[1], (dt.date(y, m, 1) - dt.date(1800, 1, 1)).days
    with netCDF4.Dataset(whole) as z:
        v = {k: np.ma.filled(z[k][:, WINDOW[0], WINDOW[1]].astype(float), np.nan) for k in ("prcp", "tmax", "tmin")}
        v |= {"lat": np.asarray(z["lat"][WINDOW[0]], float), "lon": np.asarray(z["lon"][WINDOW[1]], float), "time": np.asarray(z["time"][:], float)}
        since = z["time"].units
    whole.unlink()
    if since[:21] != "days since 1800-01-01" or not np.array_equal(np.floor(v["time"]), first + np.arange(n)) or not np.isfinite(v["prcp"]).all():
        raise ValueError(f"nClimGrid {y}-{m:02d}: times {v['time'][:2]} {since}, {np.isnan(v['prcp']).sum()} missing values")
    part = GRID / f"{y}{m:02d}.part.npz"
    np.savez(part, **v)
    part.replace(f)
    return f


def basin(site):
    d = SCENES / site
    meta = json.loads((d / "scene.json").read_text(encoding="utf-8"))
    n = meta["size"]
    mask = np.fromfile(d / meta["gauge"]["mask"], np.uint8).reshape(n, n)
    r, c = np.nonzero(mask)
    dx, (e0, n0) = meta["cellSize_m"], meta["northWest_m"]
    lon, lat = transform(meta["crs"], "EPSG:4326", (e0 + (c + .5) * dx).tolist(), (n0 - (r + .5) * dx).tolist())
    return np.array(lon), np.array(lat)


class Climate:
    def __init__(self, site):
        self.lon, self.lat = basin(site)
        self.w = None
        self.days = {}

    def month(self, y, m):
        z = np.load(month_file(y, m))
        if self.w is None:
            half = (z["lat"][1] - z["lat"][0]) / 2
            i = np.rint((self.lat - z["lat"][0]) / (2 * half)).astype(int)
            j = np.rint((self.lon - z["lon"][0]) / (2 * half)).astype(int)
            w = np.zeros((len(z["lat"]), len(z["lon"])))
            np.add.at(w, (i, j), 1)   # outside the window is an IndexError
            self.w = w / w.sum()
        for k in range(z["prcp"].shape[0]):
            v = [float((z[n][k][self.w > 0] * self.w[self.w > 0]).sum()) for n in ("prcp", "tmax", "tmin")]
            if not (v[0] >= 0 and -60 < v[2] <= v[1] < 60):
                raise ValueError(f"nClimGrid {y}-{m:02d}-{k + 1:02d}: rain {v[0]}, temperatures {v[2]} to {v[1]} over the basin")
            self.days[dt.date(y, m, k + 1)] = v

    def season(self, year):
        for a, m in MONTHS:
            if dt.date(year + a, m, 1) not in self.days:
                self.month(year + a, m)


def span(a, b):
    return [a + dt.timedelta(i) for i in range((b - a).days + 1)]


def season_days(year):
    return span(dt.date(year - 1, 11, 1), dt.date(year, 4, 30))


def day_length_h(day, lat):
    """FAO-56's eqs. 24, 25 and 34 (Allen et al. 1998)."""
    j = day.timetuple().tm_yday
    dec = 0.409 * math.sin(2 * math.pi * j / 365 - 1.39)
    return 24 / math.pi * math.acos(-math.tan(math.radians(lat)) * math.tan(dec))


def hamon_mm(t_c, hours):
    if t_c < 0:
        return 0.0
    es_pa = 610.8 * math.exp(17.27 * t_c / (t_c + 237.3))           # Pa; FAO-56 eq. 11
    rho = es_pa / (461.5 * (t_c + 273.15)) * 1000                    # g/m^3; 461.5 J/(kg K), water vapour's gas constant
    return HAMON_C * (hours / 12) ** 2 * rho / 100 * MM_PER_IN


def fetch(url, f):
    if not f.exists():
        f.parent.mkdir(parents=True, exist_ok=True)
        r = requests.get(url, headers=AGENT, timeout=300)
        r.raise_for_status()
        f.write_bytes(r.content)
    return f


def hourly_station(cl, days):
    """The nearest hourly station with enough of these days' hours: (id, name, km, {day: 24 values})."""
    page = requests.get(HPD_URL + "station-inventory/", headers=AGENT, timeout=60).text if not (HPD / "inventory.csv").exists() else ""
    if page:
        fetch(HPD_URL + "station-inventory/" + sorted(re.findall(r'href="([^"]+\.csv)"', page))[-1], HPD / "inventory.csv")
    y, x = cl.lat.mean(), cl.lon.mean()
    near = []
    for r in csv.reader((HPD / "inventory.csv").open(encoding="utf-8")):
        try:
            km = math.hypot((float(r[1]) - y) * 111.2, (float(r[2]) - x) * 111.2 * math.cos(math.radians(y)))
        except ValueError:
            continue
        a, b = r[9].split("-")
        if km <= HOURLY_MAX_KM and a <= f"{days[0]:%Y%m%d}" and b >= f"{days[-1]:%Y%m%d}":
            near.append((km, r[0], r[5].strip()))
    seen = []
    for km, sid, name in sorted(near):
        got = {}
        for r in csv.DictReader(fetch(HPD_URL + f"access/{sid}.csv", HPD / f"{sid}.csv").open(encoding="utf-8")):
            d = dt.date.fromisoformat(r["DATE"])
            if days[0] <= d <= days[-1]:
                got[d] = [int(r[f"HR{h:02d}Val"]) if int(r[f"HR{h:02d}Val"]) >= 0 and not r[f"HR{h:02d}QF"].strip() else None for h in range(24)]
        cover = sum(v is not None for d in days for v in got.get(d, [None] * 24)) / (24 * len(days))
        seen.append(f"{name} {km:.0f} km {cover:.0%}")
        if cover >= HOURLY_COVER:
            return sid, name, km, cover, got, seen
    raise ValueError(f"no hourly station within {HOURLY_MAX_KM} km has {HOURLY_COVER:.0%} of the hours: {seen}")


def rank(site, first, last):
    cl, total = Climate(site), {}
    for y in range(first, last + 1):
        cl.season(y)
        total[y] = sum(cl.days[d][0] for d in season_days(y))
    med = float(np.median(list(total.values())))
    return cl, med, sorted(total.items(), key=lambda v: (abs(v[1] - med), v[0]))


def build(site, year, whole=False):
    cl = Climate(site)
    cl.season(year)
    first = dt.date(year - 1, 11, 1) - dt.timedelta(SPIN_DAYS)
    end = dt.date(year, 10, 31) if whole else dt.date(year, 4, 30)
    days, after = span(first, end), end + dt.timedelta(1)
    for m in range(5, after.month + 1):   # the last evening's rain is in the next morning's day
        cl.month(year, m)
    lat = float(cl.lat.mean())
    sid, name, km, cover, hours, seen = hourly_station(cl, [first - dt.timedelta(1)] + days + [after])
    mm = {}
    even = [0, 0.0]
    for d in days + [after]:
        total = cl.days[d][0]
        at = [(d - dt.timedelta(1), h) for h in range(DAY_STARTS_H, 24)] + [(d, h) for h in range(DAY_STARTS_H)]
        w = [hours.get(a, [None] * 24)[h] or 0 for a, h in at]
        if sum(w) == 0:
            w = [1] * 24
            if total >= 1:
                even[0] += 1
                even[1] += total
        for (a, h), v in zip(at, w):
            mm[a, h] = mm.get((a, h), 0) + total * v / sum(w)
    pet = {}
    for y, m in sorted({(d.year, d.month) for d in days}):
        month = [d for d in cl.days if (d.year, d.month) == (y, m)]
        pet[y, m] = float(hamon_mm(np.mean([sum(cl.days[d][1:]) / 2 for d in month]), np.mean([day_length_h(d, lat) for d in month])))
    out = {"site": site, "season": year, "firstDay": first.isoformat(), "spinDays": SPIN_DAYS,
           "source": "NOAA nClimGrid-Daily v1.0.0, basin mean; hours from NOAA COOP HPD v2; Hamon 1961 (tools/gauge_rain.py)",
           "hourly": {"station": sid, "name": name, "km": round(km), "cover": round(cover, 3), "lookedAt": seen,
                      "evenDays": even[0], "evenMm": round(even[1], 1)},
           "petByMonth": {f"{y}-{m:02d}": round(v, 2) for (y, m), v in pet.items()},
           "mm": [round(mm.get((d, h), 0), 4) for d in days for h in range(24)],
           "petMmPerDay": [round(pet[d.year, d.month], 4) for d in days]}
    f = ROOT / "out" / "gauge-rain" / f"{site}-{year}{'-year' if whole else ''}.json"
    f.parent.mkdir(parents=True, exist_ok=True)
    f.write_text(json.dumps(out), encoding="utf-8")
    scored = out["mm"][24 * SPIN_DAYS:]
    print(f"{f.name}: {sum(scored):.1f} mm in {len(scored) // 24} days, most in an hour {max(scored):.1f}; hours from {name}, {km:.0f} km, "
          f"{cover:.1%}; spread evenly {even[0]} days of 1 mm or more, {even[1]:.0f} mm; PET {out['petByMonth']}")


if __name__ == "__main__":
    a = sys.argv[1:]
    if len(a) > 1 and a[0] == "fetch":
        for v in a[1:]:
            t = time.time()
            month_file(int(v[:4]), int(v[4:]))
            print(v, f"{time.time() - t:.0f} s", flush=True)
    elif len(a) == 4 and a[0] == "seasons":
        _, med, order = rank(a[1], int(a[2]), int(a[3]))
        print(f"{a[1]}: {len(order)} seasons, median {med:.1f} mm; nearest first: " + ", ".join(f"{y} {v:.1f}" for y, v in order))
    elif len(a) in (3, 4) and a[0] == "build" and a[3:] in ([], ["year"]):
        build(a[1], int(a[2]), len(a) == 4)
    else:
        raise SystemExit(__doc__)
