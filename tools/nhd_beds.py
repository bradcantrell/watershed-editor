"""The streams' beds along NHD's lines from the 10 m ground (decision 137): for each grid a scene is
shipped at, the bed elevation of each cell an NHDPlus HR flowline passes through, made to fall
monotonically downstream. scenes/<name>/nhd-beds-<n>.bin.z and an "nhdBeds" entry in scene.json.

Why: averaging the ground to coarse cells raises a narrow valley's floor where the valley closes in
and leaves flats and steps along the river (conditioning fills the pits into flats). A channel bed
cut a fixed depth below that ground steps with it, and its low flow stands level behind each step
instead of running (decision 137: on the overview at 1024 the Rivanna at Palmyra stood 1.57 m deep at
0.01 m/s, where USGS measures 0.36 m and 0.27 m/s at that discharge).

Each line's points every SAMPLE_M on the 10 m ground (3DEP 1/3 arc-second, as
data/raw/rivanna_dem_utm17n_10m.tif); in each cell the LOW_PERCENTILE-th percentile of the line's
points there (the channel's low line, not the cell's mean); the lowest of the lines through a cell.
Then one way down for each cell, the river's own order (line_order, cut_corners), a minimum carried
down it, and each level run's fall spread along it to the next lower cell. Where a river divides, the
way goes on down NHDPlus's main path (DnHydroseq). The cell's drainage area, for the bankfull depth at
load, is the largest line's through it, by DivDASqKm: NHDPlus gives the main path all that drains
to a split and a side channel only its own, where TotDASqKm gives both the whole river (open item 59:
the Rockfish's side channel had 246.36 km^2 and the river 246.32, so the river ended in it).

File: deflate-raw of uint32 count, then count x uint32 cell index (row-major, row 0 north), count x
float32 bed elevation (m, as the scene's heights), count x float32 drainage area (km^2), count x
uint8 way down (the pipe's index in model/pipes.js; 255 where the line ends inside the scene), count x
uint8 NHDPlus's Strahler order of the cell's line (0 on a side channel, which the order leaves out),
count x uint16 its GNIS name (little-endian; 0 none, k the k-th of the entry's "names"). The entry's
id covers the beds alone (all but the order and the name), as the spun-up states depend on them alone.

Usage: .venv/Scripts/python -I tools/nhd_beds.py [name ...]   (default: the overview, the one scene that
ships them: on Doyles River at 10 m 11 % of the line cells lie beside ground over 1 m lower than the
bed, on the overview 0.3 %; decision 137)
"""
import hashlib
import json
import sys
import zlib
from datetime import date
from pathlib import Path

import numpy as np
import rasterio

ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / "data" / "raw"
DEM = RAW / "rivanna_dem_utm17n_10m.tif"
SAMPLE_M = 2.0          # m between points along a line; chosen (a fifth of the 10 m ground's cell)
LOW_PERCENTILE = 10     # the low line of a line's points in a cell; chosen (the channel, not the banks it crosses; paper test, decision 137)
MIN_GRID = 512          # the smallest grid a scene is shipped at (main.js's grid caps)
WAYS = [(-1, 0), (1, 0), (0, -1), (0, 1), (-1, -1), (1, -1), (-1, 1), (1, 1)]   # (column, row) steps, row 0 north, in the order of the water's pipes (model/pipes.js)
NO_WAY = 255            # no way down on the lines: a line that ends inside the scene
CUT = (0, 0)            # a cell whose corner the line only clips: not on the river
TOL_M = 1e-6            # m; a fall smaller than this is no change, and a rise no larger is none (float rounding of the spreading); chosen


def raw_lines(name):
    for f in (RAW / f"nhd-flowlines-{name}.json", RAW / f"nhd-flowlines-{name}-order3.json"):
        if f.exists():
            return json.loads(f.read_text()), f.name
    raise SystemExit(f"{name}: no raw NHD flowlines in data/raw (tools/nhd_flowlines.py fetches them)")


def line_points(paths):
    """Points every SAMPLE_M along a line's paths, in order, with their distance along it."""
    xs, ys, ds, s = [], [], [], 0.0
    for path in paths:
        p = np.asarray(path, dtype=float)[:, :2]
        for (x0, y0), (x1, y1) in zip(p[:-1], p[1:]):
            L = float(np.hypot(x1 - x0, y1 - y0))
            n = max(1, int(L / SAMPLE_M))
            t = np.arange(n) / n
            xs.append(x0 + (x1 - x0) * t); ys.append(y0 + (y1 - y0) * t); ds.append(s + L * t); s += L
    if not xs:
        return None
    xs.append(np.array([x1])); ys.append(np.array([y1])); ds.append(np.array([s]))   # the line's end, where the next one starts
    return np.concatenate(xs), np.concatenate(ys), np.concatenate(ds)


def line_order(lines, n):
    """One way down for every cell a line passes through: {(i, j): (di, dj)}, the next cell of the river,
    and the line each cell belongs to: {(i, j): index}.

    A cell belongs to the largest of the lines through it (drainage area; a tie to the line further
    downstream). Its way down is where that line goes after its last visit to the cell, so a bend
    that comes back into a cell is cut off; where the line ends in the cell, on along the next line of
    NHDPlus's main path. None where the river leaves the map or ends for good. A next line that is
    missing though the river is still on the map stops the tool: a river cut there ponds."""
    at_seq = {l["seq"]: q for q, l in enumerate(lines)}
    after = [at_seq.get(l["down"]) for l in lines]
    cut = [l["id"] for l, a in zip(lines, after) if a is None and l["down"] and 0 <= l["cells"][-1][0] < n and 0 <= l["cells"][-1][1] < n and l["ends_inside"]]
    if cut:
        raise SystemExit(f"{len(cut)} lines end inside the map with their next line missing, e.g. {cut[:3]} (tools/nhd_flowlines.py --min-order fetches them)")
    # steps to the river's end, for ties: fewer is further downstream
    togo = {}
    for q in range(len(lines)):
        chain, c = [], q
        while c is not None and c not in togo:
            if c in chain:
                raise SystemExit(f"NHD's lines run in a circle through {lines[c]['id']}")
            chain.append(c); c = after[c]
        k = 0 if c is None else togo[c] + 1
        for c in reversed(chain):
            togo[c] = k; k += 1
    owner = {}
    for q, l in enumerate(lines):
        for k in l["last"]:
            if k not in owner or (l["area"], -togo[q]) > (lines[owner[k]]["area"], -togo[owner[k]]):
                owner[k] = q
    down = {}
    for k, q in owner.items():
        if not (0 <= k[0] < n and 0 <= k[1] < n):
            continue
        while q is not None:
            l = lines[q]
            at = l["last"].get(k, -1) + 1   # 0 where the line starts in the next cell already
            if at < len(l["cells"]):
                v = l["cells"][at]
                down[k] = (v[0] - k[0], v[1] - k[1])
                if max(abs(down[k][0]), abs(down[k][1])) != 1:
                    raise SystemExit(f"line {l['id']} jumps from cell {k} to {v}")
                break
            q = after[q]
    return down, owner


def top_down(nxt, cells, what):
    """The cells from the top down: each after everything that runs into it. What is left over is a circle."""
    into = {k: 0 for k in cells}
    for k, v in nxt.items():
        if v in into:
            into[v] += 1
    order, ready = [], [k for k, m in into.items() if not m]
    while ready:
        k = ready.pop(); order.append(k)
        v = nxt.get(k)
        if v in into:
            into[v] -= 1
            if not into[v]:
                ready.append(v)
    if len(order) != len(into):
        raise SystemExit(f"{what}: the ways down run in a circle through {len(into) - len(order)} cells")
    return order


def cut_corners(way, what):
    """A line that clips a cell's corner goes round it in two steps at right angles, and the river comes
    out a quarter too long (all lines of the three scenes; 0.98-1.05 of NHD's length with the corners
    cut). Where the cell after next is a neighbour, the way goes straight to it. A cell passed by like
    that is CUT unless a line starts in it or something else still runs into it."""
    nxt = {k: (k[0] + o[0], k[1] + o[1]) for k, o in way.items()}
    into = {k: 0 for k in way}
    for v in nxt.values():
        if v in into:
            into[v] += 1
    head = {k for k, m in into.items() if not m}
    for k in top_down(nxt, way, what):
        if k not in head and not into[k]:   # everything that ran into it now passes it by
            if nxt[k] in into:
                into[nxt[k]] -= 1
            way[k] = CUT
            continue
        while (v := nxt[k]) in nxt and (w := nxt[v]) != k and max(abs(w[0] - k[0]), abs(w[1] - k[1])) == 1:
            into[v] -= 1
            if w in into:
                into[w] += 1
            nxt[k] = w; way[k] = (w[0] - k[0], w[1] - k[1])
    return way


def beds(name, n, meta, feats, dem, T, nodata):
    west, north = meta["northWest_m"]
    dx = meta["size"] * meta["cellSize_m"] / n
    lines, bed, area = [], {}, {}
    for f in feats:
        pts = line_points((f.get("geometry") or {}).get("paths", []))
        if pts is None:
            continue
        x, y, d = pts
        i = np.floor((x - west) / dx).astype(int); j = np.floor((north - y) / dx).astype(int)
        inside = (i >= 0) & (j >= 0) & (i < n) & (j < n)
        if not inside.any():
            continue
        c, r = ~T * (x, y)
        c = np.floor(c).astype(int); r = np.floor(r).astype(int)
        ok = inside & (r >= 0) & (c >= 0) & (r < dem.shape[0]) & (c < dem.shape[1])
        z = np.full(len(x), np.nan); z[ok] = dem[r[ok], c[ok]]
        z[z == nodata] = np.nan
        if np.isnan(z[inside]).any():
            raise SystemExit(f"{name} at {n}: line {f['attributes']['nhdplusid']} has points inside the scene off the 10 m ground or on its no-data")
        at = f["attributes"]
        a = float(at["divdasqkm"] or 0)
        vals = {}
        for q in np.flatnonzero(inside):
            vals.setdefault((int(i[q]), int(j[q])), []).append(z[q])
        for k, v in vals.items():
            bed[k] = min(bed.get(k, np.inf), float(np.percentile(v, LOW_PERCENTILE)))
            area[k] = max(area.get(k, 0.0), a)
        turn = np.flatnonzero(np.r_[True, (np.diff(i) != 0) | (np.diff(j) != 0)])   # the cells in the order the line visits them
        cells = [(int(i[q]), int(j[q])) for q in turn]
        end = f["geometry"]["paths"][-1][-1]
        ends_inside = bool(west < end[0] < west + n * dx and north - n * dx < end[1] < north)
        lines.append({"id": at["nhdplusid"], "area": a, "seq": at["hydroseq"], "down": at["dnhydroseq"], "order": int(at["streamorde"] or 0) if at["streamcalc"] else 0,
                      "name": (at["gnis_name"] or "").strip() or None, "ends_inside": ends_inside, "cells": cells, "last": {k: q for q, k in enumerate(cells)}})
    down, owner = line_order(lines, n)
    way = cut_corners(down, f"{name} at {n}")
    drop = [k for k in bed if way.get(k) == CUT]
    for k in drop:
        del bed[k], area[k], way[k]
    nxt = {k: (k[0] + o[0], k[1] + o[1]) for k, o in way.items()}
    nxt = {k: v for k, v in nxt.items() if v in bed}
    order = top_down(nxt, bed, f"{name} at {n}")
    # The bed falls downstream: a minimum carried down, then each level run's fall spread along it to
    # the next lower cell, by the distance from the run's furthest head (m along the cells' centres).
    step = {k: dx * float(np.hypot(*way[k])) for k in nxt}
    for k in order:
        if k in nxt:
            bed[nxt[k]] = min(bed[nxt[k]], bed[k])
    up = {k: 0.0 for k in bed}
    for k in order:
        if k in nxt and bed[nxt[k]] == bed[k]:
            up[nxt[k]] = max(up[nxt[k]], up[k] + step[k])
    lower = {}   # the next lower bed and the distance to it
    for k in reversed(order):
        if k in nxt:
            v = nxt[k]
            if bed[v] < bed[k]:
                lower[k] = (bed[v], step[k])
            elif v in lower:
                lower[k] = (lower[v][0], lower[v][1] + step[k])
    fine = {k: b + ((lower[k][0] - b) * up[k] / (up[k] + lower[k][1]) if k in lower else 0.0) for k, b in bed.items()}
    rises = sum(fine[v] > fine[k] + TOL_M for k, v in nxt.items())
    if rises:
        raise SystemExit(f"{name} at {n}: {rises} rises downstream left along the lines")
    flat = sum(fine[k] - fine[v] < 1e-5 * step[k] for k, v in nxt.items())
    keys = sorted(fine, key=lambda k: k[1] * n + k[0])
    code = np.array([WAYS.index(way[k]) if k in way else NO_WAY for k in keys], dtype=np.uint8)
    return {"cell": np.array([k[1] * n + k[0] for k in keys], dtype=np.uint32), "bed": np.array([fine[k] for k in keys], dtype=np.float32),
            "area": np.array([area[k] for k in keys], dtype=np.float32), "way": code,
            "order": np.array([lines[owner[k]]["order"] for k in keys], dtype=np.uint8), "name": [lines[owner[k]]["name"] for k in keys], "flat": flat, "steps": len(nxt), "lines": lines, "next": nxt}


def run(name):
    path = ROOT / "scenes" / name / "scene.json"
    meta = json.loads(path.read_text())
    feats, rawname = raw_lines(name)
    with rasterio.open(DEM) as src:
        if src.crs.to_epsg() != int(meta["crs"].split(":")[1]):
            raise SystemExit(f"{name}: the 10 m ground is in {src.crs}, the scene in {meta['crs']}")
        dem, T, nodata = src.read(1).astype("float64"), src.transform, src.nodata
    grids, entry = [], {}
    n = meta["size"]
    while n >= MIN_GRID:
        grids.append(n); n //= 2
    made = {n: beds(name, n, meta, feats, dem, T, nodata) for n in grids}
    names = sorted({nm for b in made.values() for nm in b["name"] if nm})
    number = {None: 0, **{nm: q + 1 for q, nm in enumerate(names)}}
    for n, b in made.items():
        buf = np.uint32(len(b["cell"])).tobytes() + b["cell"].tobytes() + b["bed"].tobytes() + b["area"].tobytes() + b["way"].tobytes()
        labels = b["order"].tobytes() + np.array([number[nm] for nm in b["name"]], dtype="<u2").tobytes()
        co = zlib.compressobj(9, zlib.DEFLATED, -15)
        data = co.compress(buf + labels) + co.flush()
        out = f"nhd-beds-{n}.bin.z"
        (path.parent / out).write_bytes(data)
        entry[str(n)] = {"file": out, "cells": int(len(b["cell"])), "id": hashlib.sha1(buf).hexdigest()[:8]}   # the id: a spun-up state names the beds it was made on
        print(f"{name} at {n}: {len(b['cell'])} cells on NHD's lines, {int((b['way'] == NO_WAY).sum())} with no way on, {b['flat']} of {b['steps']} steps fall under 1e-5, {len(data) // 1024} kB")
    entry["encoding"] = "deflate-raw"
    entry["layout"] = "uint32 count, count x uint32 cell (row-major, row 0 north), count x float32 bed elevation (m), count x float32 drainage area (km2), count x uint8 way down (the pipe's index in model/pipes.js; 255 none), count x uint8 Strahler order (0 on a side channel), count x uint16 name (0 none, k the k-th of names)"
    entry["names"] = names
    entry["source"] = (f"{rawname} (NHDPlus HR network flowlines) on the 10 m ground ({DEM.name}): each cell's {LOW_PERCENTILE}th percentile of a line's points every "
                       f"{SAMPLE_M:g} m, the lowest line's; the way down along the largest line through the cell and on down NHDPlus's main path (dnhydroseq); drainage area divdasqkm; order streamorde; name gnis_name; falling downstream all the way, level runs spread to the next lower cell; {date.today().isoformat()}")
    entry["by"] = "tools/nhd_beds.py"
    # One line, replaced if there, so the rest of scene.json keeps its layout (as the spun states' entry).
    lines = path.read_text().rstrip().split("\n")
    line = f'  "nhdBeds": {json.dumps(entry)}'
    at = next((q for q, l in enumerate(lines) if l.startswith('  "nhdBeds": ')), -1)
    if at >= 0:
        lines[at] = line + ("," if lines[at].rstrip().endswith(",") else "")
    else:
        if lines[-1] != "}":
            raise SystemExit(f"{name}: scene.json does not end with a closing brace on its own line")
        lines[-2] += ","; lines.insert(len(lines) - 1, line)
    text = "\n".join(lines) + "\n"
    json.loads(text)
    path.write_text(text, newline="\n")


if __name__ == "__main__":
    for nm in sys.argv[1:] or ["rivanna-overview"]:
        run(nm)
