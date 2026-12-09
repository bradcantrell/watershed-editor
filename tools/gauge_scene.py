"""A parent scene round a USGS gauge outside the Rivanna DEM, for dev/analysis/gauge-basins.mjs to
cut the gauge's basin from (decision 127's held-out Rush River). As tools/rivanna_fetch.py and
rivanna_import.py: USGS 3DEP 1/3 arc-second through py3dep, reprojected to UTM 17N at 10 m
(bilinear), cut to the scene grid and conditioned with the page's own code; then NLCD 2021 on the
grid (tools/rivanna_nlcd.py). Writes out/gauge-src/<name>/ (git-ignored); the DEM in data/raw/.

Usage: .venv/Scripts/python -I tools/gauge_scene.py NAME LON0 LAT0 LON1 LAT1 [--size 2048] [--title "..."]
  (the box round the basin, in degrees; the square is centred on it)
"""
import argparse
import sys
from pathlib import Path

import numpy as np
import py3dep
import rasterio
from pyproj import Transformer
from rasterio.warp import Resampling, calculate_default_transform, reproject

sys.path.insert(0, str(Path(__file__).resolve().parent))
from rivanna_import import ROOT, make_scene  # noqa: E402
import rivanna_nlcd  # noqa: E402

UTM = "EPSG:32617"
CELL_M = 10.0
MARGIN_DEG = 0.06   # degrees of DEM round the box (about 5-6 km), so the square fits; chosen


def main():
    p = argparse.ArgumentParser()
    p.add_argument("name"); [p.add_argument(k, type=float) for k in ("lon0", "lat0", "lon1", "lat1")]
    p.add_argument("--size", type=int, default=2048); p.add_argument("--title")
    a = p.parse_args()
    raw = ROOT / "data" / "raw"; raw.mkdir(parents=True, exist_ok=True)
    geo, utm = raw / f"{a.name}_3dep_13arcsec.tif", raw / f"{a.name}_dem_utm17n_10m.tif"
    if not geo.exists():
        bbox = (a.lon0 - MARGIN_DEG, a.lat0 - MARGIN_DEG, a.lon1 + MARGIN_DEG, a.lat1 + MARGIN_DEG)
        py3dep.static_3dep_dem(bbox, crs=4326, resolution=10).rio.to_raster(geo)
    if not utm.exists():
        with rasterio.open(geo) as src:
            transform, w, h = calculate_default_transform(src.crs, UTM, src.width, src.height, *src.bounds, resolution=CELL_M)
            out = np.full((h, w), np.nan, dtype=np.float32)
            reproject(rasterio.band(src, 1), out, src_transform=src.transform, src_crs=src.crs, dst_transform=transform,
                      dst_crs=UTM, resampling=Resampling.bilinear, src_nodata=src.nodata, dst_nodata=np.nan)
            meta = dict(driver="GTiff", width=w, height=h, count=1, dtype="float32", crs=UTM, transform=transform, nodata=np.nan, compress="deflate")
            with rasterio.open(utm, "w", **meta) as dst:
                dst.write(out, 1)
    to_utm = Transformer.from_crs("EPSG:4326", UTM, always_xy=True).transform
    (x0, y0), (x1, y1) = to_utm(a.lon0, a.lat0), to_utm(a.lon1, a.lat1)
    L = a.size * CELL_M
    west = round(((x0 + x1) / 2 - L / 2) / CELL_M) * CELL_M; north = round(((y0 + y1) / 2 + L / 2) / CELL_M) * CELL_M
    folder = ROOT / "out" / "gauge-src" / a.name
    meta, _, _ = make_scene(a.name, west, north, a.size, CELL_M, a.title, dem=utm, folder=folder)
    print(f"{a.name}: {meta['size']} x {meta['size']}, {meta['heightRange_m'][0]:.1f}..{meta['heightRange_m'][1]:.1f} m, {meta['conditioning']['cellsChanged']} cells conditioned")
    rivanna_nlcd.run(a.name, folder)


if __name__ == "__main__":
    main()
