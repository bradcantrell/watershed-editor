"""Land cover for the real scenes: the National Land Cover Database (NLCD) 2021, 30 m (USGS / MRLC),
fetched from MRLC's web coverage service for a box round each scene, then put on the scene's grid
(nearest class, no blending) as one byte per cell: scenes/<name>/landcover.u8 (row 0 north, column
0 west, NLCD class codes). The scene.json gets a "landcover" entry with the source and each class's
share. The raw GeoTIFF is kept in data/raw/ (not tracked).

Usage: .venv/Scripts/python -I tools/rivanna_nlcd.py [name ...]   (default: rivanna-doyles)
"""
import json
import sys
from pathlib import Path

import numpy as np
import rasterio
import requests
from pyproj import Transformer
from rasterio.transform import from_origin
from rasterio.warp import Resampling, reproject

ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / "data" / "raw"
WCS = "https://www.mrlc.gov/geoserver/mrlc_download/wcs"
COVERAGE = "mrlc_download__NLCD_2021_Land_Cover_L48"
NLCD_CRS = "EPSG:5070"   # CONUS Albers, NLCD's own grid
MARGIN_M = 300           # m of NLCD round the scene, so the warp has data at its edges
CLASSES = {
    11: "open water", 21: "developed, open space", 22: "developed, low", 23: "developed, medium", 24: "developed, high",
    31: "barren", 41: "deciduous forest", 42: "evergreen forest", 43: "mixed forest", 52: "shrub / scrub",
    71: "grassland / herbaceous", 81: "pasture / hay", 82: "cultivated crops", 90: "woody wetlands", 95: "emergent herbaceous wetlands",
}


def fetch(name, meta):
    west, north = meta["northWest_m"]
    L = meta["size"] * meta["cellSize_m"]
    to_albers = Transformer.from_crs(meta["crs"], NLCD_CRS, always_xy=True)
    xs, ys = to_albers.transform([west, west + L, west, west + L], [north, north, north - L, north - L])
    x0, x1 = min(xs) - MARGIN_M, max(xs) + MARGIN_M
    y0, y1 = min(ys) - MARGIN_M, max(ys) + MARGIN_M
    RAW.mkdir(parents=True, exist_ok=True)
    out = RAW / f"nlcd2021-{name}.tif"
    if not out.exists():
        params = [("service", "WCS"), ("version", "2.0.1"), ("request", "GetCoverage"), ("coverageId", COVERAGE),
                  ("subset", f"X({x0:.0f},{x1:.0f})"), ("subset", f"Y({y0:.0f},{y1:.0f})"), ("format", "image/geotiff")]
        r = requests.get(WCS, params=params, timeout=300)
        if r.status_code != 200 or not r.content.startswith((b"II*", b"MM\x00*")):
            raise SystemExit(f"{name}: the coverage service did not return a GeoTIFF ({r.status_code}): {r.text[:300]}")
        out.write_bytes(r.content)
    return out


def to_grid(name, meta, tif):
    n, dx = meta["size"], meta["cellSize_m"]
    west, north = meta["northWest_m"]
    dst = np.zeros((n, n), dtype=np.uint8)
    with rasterio.open(tif) as src:
        reproject(source=rasterio.band(src, 1), destination=dst, dst_transform=from_origin(west, north, dx, dx),
                  dst_crs=meta["crs"], resampling=Resampling.nearest, dst_nodata=0)
    bad = np.isin(dst, list(CLASSES), invert=True)
    if bad.any():
        raise SystemExit(f"{name}: {int(bad.sum())} cells have no NLCD class (codes {sorted(set(np.unique(dst[bad]).tolist()))})")
    return dst


def run(name, folder=None):
    path = (Path(folder) if folder else ROOT / "scenes" / name) / "scene.json"
    meta = json.loads(path.read_text())
    grid = to_grid(name, meta, fetch(name, meta))
    (path.parent / "landcover.u8").write_bytes(grid.tobytes())
    codes, counts = np.unique(grid, return_counts=True)
    share = {f"{int(c)} {CLASSES[int(c)]}": round(float(k) / grid.size, 4) for c, k in zip(codes, counts)}
    meta["landcover"] = {
        "file": "landcover.u8",
        "format": "uint8, NLCD class codes, row-major, row 0 north, column 0 west",
        "source": "National Land Cover Database 2021 (USGS / MRLC), 30 m, CONUS Albers; MRLC web coverage service, coverage " + COVERAGE,
        "toGrid": "reprojected to the scene grid by nearest class (no blending)",
        "share": share,
    }
    path.write_text(json.dumps(meta, indent=2) + "\n", newline="\n")
    print(f"{name}: " + ", ".join(f"{k} {v * 100:.1f} %" for k, v in share.items()))


if __name__ == "__main__":
    for nm in sys.argv[1:] or ["rivanna-doyles"]:
        run(nm)
