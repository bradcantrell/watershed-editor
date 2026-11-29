"""Measure Rivanna headwater candidates for the main 10 m scene and make a scene for each.

For each candidate (one HUC12 or a group): area, relief inside the basin (3DEP), the square
(10.24 km for a 1024 grid, 20.48 km for 2048) placed to hold as much of the basin as it can, the
share of the basin inside it, and the reservoirs and lakes over 5 ha in the basin (NHD
Waterbody, large scale). Writes out/candidates.json and scenes/<name>/ for each.

Usage: .venv/Scripts/python -I tools/rivanna_candidates.py
"""
import json
from pathlib import Path

import numpy as np
import rasterio
import requests
from pyproj import Transformer
from rasterio.features import geometry_mask
from shapely.geometry import box, mapping, shape
from shapely.ops import transform, unary_union

import sys
sys.path.insert(0, str(Path(__file__).resolve().parent))
from rivanna_import import DEM, ROOT, make_scene  # noqa: E402

RAW = ROOT / "data" / "raw"
NHD = "https://hydro.nationalmap.gov/arcgis/rest/services/nhd/MapServer/12/query"
MIN_WATERBODY_KM2 = 0.05            # 5 ha; chosen
PLACE_STEP_M = 250                  # m; chosen, step when placing the square
CELL = 10.0

# (name, title, HUC12 codes, grid size). Codes from WBD HUC8 02080204.
CANDIDATES = [
    ("rivanna-moormans-north-fork", "North Fork Moormans River (Sugar Hollow)", ["020802040103"], 1024),
    ("rivanna-doyles", "Doyles River", ["020802040104"], 1024),
    ("rivanna-buck-mountain", "Buck Mountain Creek", ["020802040201"], 1024),
    ("rivanna-ivy", "Little Ivy Creek - Ivy Creek", ["020802040202"], 1024),
    ("rivanna-swift-run", "Swift Run (North Fork Rivanna)", ["020802040302"], 1024),
    ("rivanna-moormans", "Moormans River, whole (North Fork, Doyles, Wards Creek)", ["020802040103", "020802040104", "020802040105"], 2048),
    ("rivanna-north-fork-headwaters", "North Fork Rivanna headwaters (Lynch River, Swift Run)", ["020802040301", "020802040302"], 2048),
    ("rivanna-mechums", "Mechums River (Stockton Creek, Beaver Creek)", ["020802040101", "020802040102"], 2048),
]


def main():
    h12 = json.loads((RAW / "wbd_huc12_02080204.geojson").read_text())
    by = {f["properties"]["huc12"]: f for f in h12["features"]}
    with rasterio.open(DEM) as src:
        to_utm = Transformer.from_crs("EPSG:4326", src.crs, always_xy=True).transform
        # Where the DEM has data: the geographic 3DEP box, in UTM (the UTM raster's corners are empty).
        with rasterio.open(RAW / "rivanna_3dep_13arcsec.tif") as g:
            dem_box = transform(Transformer.from_crs(g.crs, src.crs, always_xy=True).transform, box(*g.bounds)).buffer(-100)
        results = []
        for name, title, codes, size in CANDIDATES:
            missing = [c for c in codes if c not in by]
            if missing:
                raise SystemExit(f"{name}: HUC12 {missing} not in the WBD download")
            geo = unary_union([shape(by[c]["geometry"]) for c in codes])
            basin = transform(to_utm, geo)
            side = size * CELL
            # Place the square: the most basin inside, within the DEM; ties go to the most central.
            x0, y0, x1, y1 = basin.bounds
            best = None
            # West edges from where the square's east edge meets the basin's east to where its west
            # edge meets the basin's west (either order: the basin may be wider than the square).
            wl, wh = sorted((x1 - side, x0))
            nl, nh = sorted((y0 + side, y1))
            for west in np.arange(wl, wh + PLACE_STEP_M, PLACE_STEP_M):
                for north in np.arange(nl, nh + PLACE_STEP_M, PLACE_STEP_M):
                    sq = box(west, north - side, west + side, north)
                    if not dem_box.contains(sq):
                        continue
                    inside = basin.intersection(sq).area
                    off = sq.centroid.distance(basin.centroid)
                    if best is None or inside > best[0] + 1 or (abs(inside - best[0]) <= 1 and off < best[1]):
                        best = (inside, off, float(west), float(north))
            if best is None:
                raise SystemExit(f"{name}: no square of {side} m fits inside the DEM")
            inside, _, west, north = best
            # Relief inside the basin.
            win = rasterio.windows.from_bounds(*basin.bounds, transform=src.transform).round_offsets().round_lengths()
            z = src.read(1, window=win)
            m = geometry_mask([mapping(basin)], out_shape=z.shape, transform=src.window_transform(win), invert=True)
            zb = z[m & np.isfinite(z)]
            # Lakes and reservoirs.
            r = requests.post(NHD, data={"geometry": json.dumps({"rings": [list(map(list, geo.exterior.coords))] if geo.geom_type == "Polygon" else [list(map(list, p.exterior.coords)) for p in geo.geoms], "spatialReference": {"wkid": 4326}}),
                                          "geometryType": "esriGeometryPolygon", "inSR": 4326, "spatialRel": "esriSpatialRelIntersects",
                                          "where": f"AREASQKM >= {MIN_WATERBODY_KM2}", "outFields": "GNIS_NAME,AREASQKM,FTYPE", "returnGeometry": "false", "f": "json"}, timeout=180)
            r.raise_for_status()
            water = sorted(({"name": f["attributes"].get("GNIS_NAME") or "(unnamed)", "km2": round(f["attributes"]["AREASQKM"], 3),
                             "ftype": f["attributes"].get("FTYPE")} for f in r.json().get("features", [])), key=lambda w: -w["km2"])
            item = {
                "name": name, "title": title, "huc12": codes, "grid": size, "square_km": side / 1000,
                "area_km2": round(basin.area / 1e6, 1), "shareInSquare": round(inside / basin.area, 3),
                "squareShareInBasin": round(inside / side ** 2, 3),
                "relief_m": round(float(zb.max() - zb.min()), 0), "lowest_m": round(float(zb.min()), 0), "highest_m": round(float(zb.max()), 0),
                "waterbodies": water, "northWest_m": [west, north],
            }
            meta, _, _ = make_scene(name, west, north, size, CELL, title, extra={"basin": {k: item[k] for k in ("huc12", "area_km2", "shareInSquare", "relief_m")},
                                                                                "outline": [list(c) for c in (basin.exterior.coords if basin.geom_type == "Polygon" else max(basin.geoms, key=lambda g: g.area).exterior.coords)]})
            item["conditioning"] = meta["conditioning"]
            results.append(item)
            print(f"{name}: {item['area_km2']} km2, {item['shareInSquare'] * 100:.0f} % in the {side / 1000:.2f} km square, relief {item['relief_m']:.0f} m, "
                  f"water {[w['name'] + ' ' + str(w['km2']) for w in water[:3]]}, changed {meta['conditioning']['cellsChanged']} cells")
    out = ROOT / "out"
    out.mkdir(exist_ok=True)
    (out / "candidates.json").write_text(json.dumps(results, indent=2))


if __name__ == "__main__":
    main()
