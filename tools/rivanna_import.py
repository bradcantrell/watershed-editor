"""Make a scene the page can open from the reprojected 3DEP DEM (see tools/rivanna_fetch.py).

A scene is a folder scenes/<name>/ with
  heights.f32  float32 little-endian, size x size, row-major, row 0 = north, column 0 = west
  scene.json   size, cell size, CRS, the UTM coordinates of the north-west corner, source,
               and what conditioning changed

The square is cut from the DEM by bilinear resampling onto a grid whose cell centres are at
origin + (i + 0.5, -(j + 0.5)) x cell. Every cell is then made to drain to an edge with the
page's own code (tools/condition.mjs runs model/fill.js), so imported and generated terrain are
treated alike.

Usage (west, north: UTM 17N metres of the square's north-west corner):
  .venv/Scripts/python -I tools/rivanna_import.py <name> <west> <north> [--size 1024] [--cell 10] [--title "..."]
"""
import argparse
import json
import os
import subprocess
import tempfile
from pathlib import Path

import numpy as np
import py3dep
import rasterio
from pyproj import Transformer
from rasterio.transform import from_origin
from rasterio.warp import Resampling, reproject

ROOT = Path(__file__).resolve().parents[1]
DEM = ROOT / "data" / "raw" / "rivanna_dem_utm17n_10m.tif"
SOURCE = ("USGS 3D Elevation Program (3DEP) 1/3 arc-second DEM, via py3dep static_3dep_dem; "
          "reprojected to UTM 17N at 10 m (bilinear), then cut to the scene grid (bilinear at 10 m, area average when coarser)")


def cut(west, north, size, cell, dem=None):
    """Bilinear resample of the DEM (default the Rivanna one) onto the scene grid."""
    out = np.full((size, size), np.nan, dtype=np.float32)
    with rasterio.open(dem or DEM) as src:
        reproject(rasterio.band(src, 1), out, src_transform=src.transform, src_crs=src.crs,
                  dst_transform=from_origin(west, north, cell, cell), dst_crs=src.crs,
                  resampling=Resampling.bilinear if cell <= 10 else Resampling.average,   # coarser than the 10 m source: average, so it does not alias
                  src_nodata=np.nan, dst_nodata=np.nan)
        crs = src.crs.to_string()
    if np.isnan(out).any():
        raise SystemExit(f"{int(np.isnan(out).sum())} cells of the square fall outside the DEM")
    return out, crs


def condition(h):
    """Run tools/condition.mjs (model/fill.js) on the grid; returns the conditioned grid and its stats."""
    size = h.shape[0]
    with tempfile.TemporaryDirectory(prefix="watershed-") as tmp:   # under %TEMP%, removed afterwards
        a, b = Path(tmp) / "in.f32", Path(tmp) / "out.f32"
        h.astype("<f4").tofile(a)
        r = subprocess.run(["node", str(ROOT / "tools" / "condition.mjs"), str(a), str(b), str(size)],
                           capture_output=True, text=True, cwd=ROOT)
        if r.returncode != 0:
            raise SystemExit(f"conditioning failed: {r.stderr.strip()}")
        out = np.fromfile(b, dtype="<f4").reshape(size, size)
    return out, json.loads(r.stdout)


GEOREF_POINTS = 20                 # count; chosen
GEOREF_SLOPE = (0.15, 0.6)         # m/m; chosen: on slopes a one-cell shift changes the height by 1.5-6 m
GEOREF_SEED = 1                    # chosen


def georef_points(raw, h, west, north, cell, crs):
    """Cells on slopes that conditioning left alone, with their height from 3DEP queried by
    longitude and latitude (py3dep elevation_bycoords, 3DEP 10 m), independently of the grid."""
    size = raw.shape[0]
    gy, gx = np.gradient(raw, cell)
    slope = np.hypot(gx, gy)
    ok = (slope >= GEOREF_SLOPE[0]) & (slope <= GEOREF_SLOPE[1]) & (raw == h)
    ok[:2, :] = ok[-2:, :] = ok[:, :2] = ok[:, -2:] = False
    js, is_ = np.nonzero(ok)
    if len(js) < GEOREF_POINTS:
        raise SystemExit(f"only {len(js)} cells fit for georeference points")
    pick = np.random.default_rng(GEOREF_SEED).choice(len(js), GEOREF_POINTS, replace=False)
    to_ll = Transformer.from_crs(crs, "EPSG:4326", always_xy=True).transform
    pts = []
    for k in pick:
        i, j = int(is_[k]), int(js[k])
        x, y = west + (i + 0.5) * cell, north - (j + 0.5) * cell
        pts.append({"cell": [i, j], "utm_m": [x, y], "lonlat": list(to_ll(x, y))})
    elev = py3dep.elevation_bycoords([tuple(p["lonlat"]) for p in pts], crs=4326, source="tep")
    for p, e in zip(pts, elev):
        p["dem3dep_m"] = float(e)
    return {"source": "py3dep elevation_bycoords (source 'tep', 3DEP 10 m), queried by longitude/latitude",
            "points": pts}


def make_scene(name, west, north, size=1024, cell=10.0, title=None, extra=None, dem=None, folder=None):
    raw, crs = cut(west, north, size, cell, dem)
    h, stats = condition(raw)
    georef = georef_points(raw, h, west, north, cell, crs)
    folder = Path(folder) if folder else ROOT / "scenes" / name
    folder.mkdir(parents=True, exist_ok=True)
    h.astype("<f4").tofile(folder / "heights.f32")
    meta = {
        "format": "watershed-scene/1",
        "name": name, "title": title or name,
        "size": size, "cellSize_m": cell,
        "crs": crs, "northWest_m": [west, north],
        "centre_m": [west + size * cell / 2, north - size * cell / 2],
        "heights": "heights.f32", "heightsFormat": "float32 little-endian, row-major, row 0 north, column 0 west",
        "heightRange_m": [float(h.min()), float(h.max())],
        "source": SOURCE,
        "conditioning": {"method": "constrained breaching then filling, model/fill.js (Lindsay 2016; Barnes et al. 2014)",
                         "cellsChanged": stats["changed"], "cellsCut": stats["cutCells"], "cellsFilled": stats["fillCells"],
                         "maxCut_m": stats["maxCut"], "maxFill_m": stats["maxFill"],
                         "breachMaxDepth_m": stats["breachMaxDepth_m"], "breachMaxLength_cells": stats["breachMaxLength_cells"]},
        "georeference": georef,
        **(extra or {}),
    }
    (folder / "scene.json").write_text(json.dumps(meta, indent=2))
    return meta, raw, h


def main():
    p = argparse.ArgumentParser()
    p.add_argument("name"); p.add_argument("west", type=float); p.add_argument("north", type=float)
    p.add_argument("--size", type=int, default=1024); p.add_argument("--cell", type=float, default=10.0); p.add_argument("--title")
    a = p.parse_args()
    meta, _, _ = make_scene(a.name, a.west, a.north, a.size, a.cell, a.title)
    print(json.dumps(meta, indent=2))


if __name__ == "__main__":
    main()
