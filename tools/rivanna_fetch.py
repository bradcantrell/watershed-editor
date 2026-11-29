"""Fetch the Rivanna River basin data into data/raw/ (git-ignored).

- Basin boundary (HUC8 02080204, "Rivanna") and its 22 HUC12 subwatersheds from the USGS
  Watershed Boundary Dataset, National Map service hydro.nationalmap.gov/arcgis/rest/services/wbd.
- Elevation: USGS 3DEP 1/3 arc-second DEM (about 10 m) over the basin plus a margin, through
  py3dep (static 3DEP DEM), then reprojected to UTM zone 17N (EPSG:32617) at 10 m (bilinear).

Usage: .venv/Scripts/python -I tools/rivanna_fetch.py
"""
import json
from pathlib import Path

import numpy as np
import py3dep
import rasterio
import requests
from rasterio.warp import Resampling, calculate_default_transform, reproject
from shapely.geometry import shape

ROOT = Path(__file__).resolve().parents[1]
RAW = ROOT / "data" / "raw"
WBD = "https://hydro.nationalmap.gov/arcgis/rest/services/wbd/MapServer"
HUC8 = "02080204"
UTM = "EPSG:32617"
CELL_M = 10.0
MARGIN_DEG = 0.12   # about 11-13 km around the basin, room for a 20 km square on a headwater at the edge; chosen


def wbd(layer, where):
    r = requests.get(f"{WBD}/{layer}/query", params={"where": where, "outFields": "*", "f": "geojson", "outSR": 4326}, timeout=180)
    r.raise_for_status()
    return r.json()


def main():
    RAW.mkdir(parents=True, exist_ok=True)
    h8 = wbd(4, f"huc8='{HUC8}'")
    if len(h8["features"]) != 1 or h8["features"][0]["properties"]["name"] != "Rivanna":
        raise SystemExit(f"WBD did not return the Rivanna HUC8: {[f['properties'] for f in h8['features']]}")
    h12 = wbd(6, f"huc12 LIKE '{HUC8}%'")
    (RAW / f"wbd_huc8_{HUC8}.geojson").write_text(json.dumps(h8))
    (RAW / f"wbd_huc12_{HUC8}.geojson").write_text(json.dumps(h12))
    print(f"WBD: HUC8 {HUC8} Rivanna, {h8['features'][0]['properties']['areasqkm']:.1f} km2; {len(h12['features'])} HUC12s")

    basin = shape(h8["features"][0]["geometry"])
    x0, y0, x1, y1 = basin.bounds
    bbox = (x0 - MARGIN_DEG, y0 - MARGIN_DEG, x1 + MARGIN_DEG, y1 + MARGIN_DEG)
    geo = RAW / "rivanna_3dep_13arcsec.tif"
    if not geo.exists():
        dem = py3dep.static_3dep_dem(bbox, crs=4326, resolution=10)
        dem.rio.to_raster(geo)
    with rasterio.open(geo) as src:
        print(f"3DEP: {src.width} x {src.height}, {src.crs}, res {src.res}")
        transform, w, h = calculate_default_transform(src.crs, UTM, src.width, src.height, *src.bounds, resolution=CELL_M)
        out = np.full((h, w), np.nan, dtype=np.float32)
        reproject(rasterio.band(src, 1), out, src_transform=src.transform, src_crs=src.crs, dst_transform=transform,
                  dst_crs=UTM, resampling=Resampling.bilinear, src_nodata=src.nodata, dst_nodata=np.nan)
        meta = dict(driver="GTiff", width=w, height=h, count=1, dtype="float32", crs=UTM, transform=transform, nodata=np.nan, compress="deflate")
        with rasterio.open(RAW / "rivanna_dem_utm17n_10m.tif", "w", **meta) as dst:
            dst.write(out, 1)
    print(f"UTM 17N 10 m: {w} x {h}, {np.nanmin(out):.1f} .. {np.nanmax(out):.1f} m")


if __name__ == "__main__":
    main()
