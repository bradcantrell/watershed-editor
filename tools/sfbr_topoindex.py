"""South Fork Brokenback Run (SFBR; Scanlon, Raffensperger, Hornberger and Clapp 2000, WRR 36(9)):
the basin from USGS 3DEP at 30 m, and its mean topographic index lambda = mean ln(a / tan beta), by
MFD (Quinn et al. 1991, as Wolock 1993, USGS WRIR 93-4124, which the paper used) and by D8, for the
groundwater zone's transmissivity T0gw = Q0gw exp(lambda) (decision 123). Not part of the page.

  python -I tools/sfbr_topoindex.py OUTDIR along             # tributaries into Brokenback Run's main stem
  python -I tools/sfbr_topoindex.py OUTDIR index E N [HA]    # the basin above cell (E, N), UTM 17N m;
                                                             # HA: walk up its trunk while >= HA hectares
  python -I tools/sfbr_topoindex.py OUTDIR find              # any tributary near 237 ha in the box

OUTDIR holds the 30 m DEM (fetched once through py3dep) and, for `along`, bb.geojson: NHD's
Brokenback Run flowlines (hydro.nationalmap.gov/arcgis/rest/services/nhd/MapServer/6, gnis_name
LIKE '%Brokenback%'). Decision 123's outlet: index 733556 4272143 237 (244 ha, lambda MFD 7.01).
"""
import sys, json, heapq
from pathlib import Path
import numpy as np

out = Path(sys.argv[1]); out.mkdir(parents=True, exist_ok=True)
mode = sys.argv[2]
UTM = "EPSG:32617"
import os
CELL = float(os.environ.get("SFBR_CELL_M", 30))   # m; Scanlon 2000 used the USGS 30 m DEM (p. 2576); other sizes for the model's own grids
BBOX = (-78.39, 38.53, -78.26, 38.61)   # lon/lat round Brokenback Run (the Park Service's sites BB06, BB10, VT58)
TARGET_HA = 237.0

dem_f = out / f"dem{CELL:g}.npy"
if not dem_f.exists():
    import py3dep, rasterio
    from rasterio.warp import Resampling, calculate_default_transform, reproject
    from shapely.geometry import box
    d = py3dep.get_dem(box(*BBOX), resolution=10, crs=4326)   # 1/3 arc-second 3DEP
    src = d if d.rio.crs else d.rio.write_crs(4326)
    print("3DEP crs", d.rio.crs, d.shape)
    dst = src.rio.reproject(UTM, resolution=CELL, resampling=Resampling.average)
    z = dst.values.astype(np.float64)
    z[~np.isfinite(z)] = np.nan
    np.save(dem_f, z)
    t = dst.rio.transform()
    json.dump({"x0": t.c, "y0": t.f, "dx": t.a, "dy": t.e}, open(out / f"dem{CELL:g}.json", "w"))
z = np.load(dem_f); T = json.load(open(out / f"dem{CELL:g}.json"))
ny, nx = z.shape
valid = np.isfinite(z)
OFF = [(-1, -1), (-1, 0), (-1, 1), (0, -1), (0, 1), (1, -1), (1, 0), (1, 1)]
DIST = [CELL * (2 ** 0.5 if a and b else 1) for a, b in OFF]
CL = [CELL * (0.354 if a and b else 0.5) for a, b in OFF]   # Quinn et al. 1991's contour lengths

# Priority-flood fill (Barnes et al. 2014) with a tiny gradient so every cell drains.
f = np.where(valid, z, np.inf).copy()
done = np.zeros_like(valid); pq = []
for j in range(ny):
    for i in range(nx):
        if valid[j, i] and (j in (0, ny - 1) or i in (0, nx - 1) or any(not valid[min(max(j + a, 0), ny - 1), min(max(i + b, 0), nx - 1)] for a, b in OFF)):
            heapq.heappush(pq, (f[j, i], j, i)); done[j, i] = True
while pq:
    h, j, i = heapq.heappop(pq)
    for a, b in OFF:
        jj, ii = j + a, i + b
        if 0 <= jj < ny and 0 <= ii < nx and valid[jj, ii] and not done[jj, ii]:
            f[jj, ii] = max(f[jj, ii], h + 1e-4); done[jj, ii] = True; heapq.heappush(pq, (f[jj, ii], jj, ii))

order = np.argsort(np.where(valid, f, -np.inf), axis=None)[::-1]   # high to low
def receivers_d8():
    rec = -np.ones(ny * nx, dtype=np.int64)
    for k in range(ny * nx):
        j, i = divmod(k, nx)
        if not valid[j, i]: continue
        best, bk = 0.0, -1
        for (a, b), dd in zip(OFF, DIST):
            jj, ii = j + a, i + b
            if 0 <= jj < ny and 0 <= ii < nx and valid[jj, ii]:
                s = (f[j, i] - f[jj, ii]) / dd
                if s > best: best, bk = s, jj * nx + ii
        rec[k] = bk
    return rec
rec = receivers_d8()
area = np.where(valid.ravel(), CELL * CELL, 0.0)
for k in order:
    if valid.ravel()[k] and rec[k] >= 0: area[rec[k]] += area[k]

def utm(k):
    j, i = divmod(int(k), nx); return T["x0"] + (i + 0.5) * T["dx"], T["y0"] + (j + 0.5) * T["dy"]

if mode == "along":
    # Tributaries into Brokenback Run's main stem (the NHD line, bb.geojson): main-stem cells are D8
    # cells within 2 cells of the line with area > 100 ha; donors into them with area > 30 ha that are
    # not main-stem cells.
    from pyproj import Transformer
    tr = Transformer.from_crs(4326, UTM, always_xy=True), Transformer.from_crs(UTM, 4326, always_xy=True)
    g = json.load(open(out / "bb.geojson")); pts = []
    for f in g["features"]:
        cs = f["geometry"]["coordinates"]; cs = cs if isinstance(cs[0][0], float) else [c for part in cs for c in part]
        for lo, la in cs: pts.append(tr[0].transform(lo, la))
    stem = set()
    for E, N in pts:
        i0, j0 = int((E - T["x0"]) / T["dx"]), int((N - T["y0"]) / T["dy"])
        for a in range(-2, 3):
            for b in range(-2, 3):
                k = (j0 + a) * nx + i0 + b
                if area[k] > 100e4: stem.add(k)
    seen = []
    for k in range(ny * nx):
        r = int(rec[k])
        if r in stem and k not in stem and area[k] > 30e4:
            E, N = utm(k); lo, la = tr[1].transform(E, N)
            # side: compare with the nearest line point's latitude
            near = min(pts, key=lambda q: (q[0] - E) ** 2 + (q[1] - N) ** 2)
            seen.append((E, N, area[k] / 1e4, "south" if N < near[1] else "north", lo, la, float(z.ravel()[k])))
    for s_ in sorted(seen): print("E %.0f N %.0f: %.0f ha from the %s, at %.4f %.4f, %.0f m" % s_)
    sys.exit()

if mode == "find":
    # Confluences: a cell whose receiver's area is much larger (a tributary entering a bigger stream),
    # with the tributary's own area near TARGET_HA.
    cands = []
    for k in range(ny * nx):
        r = rec[k]
        if r < 0 or not valid.ravel()[k]: continue
        a = area[k] / 1e4
        if 150 < a < 350 and area[r] - area[k] > 2 * area[k]:
            cands.append((abs(a - TARGET_HA), a, area[r] / 1e4, *utm(k), float(z.ravel()[k])))
    cands.sort()
    for c in cands[:15]: print("tributary %.0f ha into %.0f ha at E %.0f N %.0f, %.0f m" % c[1:])
    from pyproj import Transformer
    tr = Transformer.from_crs(UTM, 4326, always_xy=True)
    for c in cands[:15]: print("  lon/lat %.4f %.4f" % tr.transform(c[3], c[4]))
    sys.exit()

# index: the basin above the outlet (E, N), lambda by D8 and by MFD over it.
E, N = float(sys.argv[3]), float(sys.argv[4])
i0, j0 = int((E - T["x0"]) / T["dx"]), int((N - T["y0"]) / T["dy"])
k0 = j0 * nx + i0
# Snapped, so the same point serves every cell size: the cell within SNAP_M draining most while under
# SNAP_MAX_HA (the tributary's mouth, not Brokenback Run's main stem beside it).
SNAP_M, SNAP_MAX_HA = 150.0, 300.0
r = int(SNAP_M / CELL) + 1
near = [(j0 + a) * nx + i0 + b for a in range(-r, r + 1) for b in range(-r, r + 1)
        if 0 <= j0 + a < ny and 0 <= i0 + b < nx and (a * a + b * b) * CELL * CELL <= SNAP_M ** 2 and area[(j0 + a) * nx + i0 + b] < SNAP_MAX_HA * 1e4]
k0 = max(near, key=lambda q: area[q])
if len(sys.argv) > 5:   # walk up the largest donor while the area stays at least the target
    upd = {}
    for k in range(ny * nx):
        if rec[k] >= 0: upd.setdefault(int(rec[k]), []).append(k)
    while True:
        ds = upd.get(k0, [])
        if not ds: break
        kb = max(ds, key=lambda q: area[q])
        if area[kb] < float(sys.argv[5]) * 1e4: break
        k0 = kb
inb = np.zeros(ny * nx, dtype=bool); inb[k0] = True
# The basin: every cell whose D8 path reaches the outlet.
up = {}
for k in range(ny * nx):
    if rec[k] >= 0: up.setdefault(int(rec[k]), []).append(k)
stack = [k0]
while stack:
    k = stack.pop()
    for u in up.get(k, []):
        if not inb[u]: inb[u] = True; stack.append(u)
nb = int(inb.sum())
# D8: a per unit contour length = area / CELL; tan beta = the D8 slope (at least a small floor).
fl = f.ravel()
def slope_d8(k):
    r = rec[k]
    if r < 0: return 1e-3
    j, i = divmod(k, nx); jj, ii = divmod(int(r), nx)
    return max((fl[k] - fl[r]) / (CELL * (2 ** 0.5 if (j != jj and i != ii) else 1)), 1e-3)
lam_d8 = np.mean([np.log(area[k] / CELL / slope_d8(k)) for k in np.flatnonzero(inb)])
# MFD (Quinn et al. 1991): area split among lower neighbours by tan beta x contour length; the cell's
# a = its accumulated area over its total contour length to the lower neighbours; tan beta the
# weighted mean slope (Wolock 1993).
amfd = np.where(inb, CELL * CELL, 0.0); lam = []
for k in order:
    if not inb[k]: continue
    j, i = divmod(k, nx); w = []; tot = 0.0
    for (a, b), dd, cl in zip(OFF, DIST, CL):
        jj, ii = j + a, i + b
        if 0 <= jj < ny and 0 <= ii < nx and valid[jj, ii]:
            s = (fl[k] - fl[jj * nx + ii]) / dd
            if s > 0: w.append((jj * nx + ii, s, cl)); tot += s * cl
    if not w:
        lam.append(np.log(amfd[k] / CELL / 1e-3)); continue
    L = sum(cl for _, _, cl in w); tanb = tot / L
    lam.append(np.log(amfd[k] / L / max(tanb, 1e-3)))
    for kk, s, cl in w:
        if inb[kk]: amfd[kk] += amfd[k] * s * cl / tot
# The divides: peaks of the DEM (local maxima over 900 m within 300 m), and how near the basin's
# cells come to each; the basin's own highest and lowest cells.
from pyproj import Transformer
trb = Transformer.from_crs(UTM, 4326, always_xy=True)
zz = z.ravel(); bk = np.flatnonzero(inb); bj, bi = np.divmod(bk, nx)
peaks = []
for j in range(10, ny - 10):
    for i in range(10, nx - 10):
        v = z[j, i]
        if np.isfinite(v) and v > 900 and v >= np.nanmax(z[j - 10:j + 11, i - 10:i + 11]):
            dmin = np.min(np.hypot(bj - j, bi - i)) * CELL
            peaks.append((float(v), *trb.transform(*utm(j * nx + i)), float(dmin)))
for pk in sorted([q for q in peaks if q[3] < 1500], reverse=True)[:8]: print("peak %.0f m at %.4f %.4f: the basin comes within %.0f m" % pk)
kmax, kmin = bk[np.argmax(zz[bk])], bk[np.argmin(zz[bk])]
print("basin top %.0f m at %.4f %.4f; outlet %.0f m" % (zz[kmax], *trb.transform(*utm(kmax)), zz[kmin]))
res = {"outlet_E": utm(k0)[0], "outlet_N": utm(k0)[1], "cells": nb, "area_ha": nb * CELL * CELL / 1e4, "cell_m": CELL,
       "lambda_mfd": float(np.mean(lam)), "lambda_d8": float(lam_d8), "relief_m": float(np.nanmax(z.ravel()[inb]) - np.nanmin(z.ravel()[inb]))}
print(json.dumps(res, indent=1))
json.dump(res, open(out / "sfbr-index.json", "w"), indent=1)
