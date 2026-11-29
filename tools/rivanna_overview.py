"""The whole Rivanna basin as one overview scene: scenes/rivanna-overview, 2048 x 2048 at 38 m
(77.8 km), centred on the basin (HUC8 02080204, about 62 x 67 km). Heights are averaged from
the 10 m DEM. Not tracked (16.8 MB); this script rebuilds it.

Usage: .venv/Scripts/python -I tools/rivanna_overview.py
"""
import json
import sys
from pathlib import Path

from pyproj import Transformer
from shapely.geometry import shape
from shapely.ops import transform

sys.path.insert(0, str(Path(__file__).resolve().parent))
from rivanna_import import ROOT, make_scene  # noqa: E402

SIZE = 2048
CELL_M = 38.0   # m; chosen: the square (77.8 km) holds the basin with about 5 km to spare and stays inside the downloaded DEM (40 m, 81.9 km, ran past it)


def main():
    h8 = json.loads((ROOT / "data" / "raw" / "wbd_huc8_02080204.geojson").read_text())
    basin = transform(Transformer.from_crs("EPSG:4326", "EPSG:32617", always_xy=True).transform, shape(h8["features"][0]["geometry"]))
    x0, y0, x1, y1 = basin.bounds
    side = SIZE * CELL_M
    if max(x1 - x0, y1 - y0) > side:
        raise SystemExit("the basin does not fit the overview square")
    west = round(((x0 + x1) / 2 - side / 2) / CELL_M) * CELL_M
    north = round(((y0 + y1) / 2 + side / 2) / CELL_M) * CELL_M
    outline = [list(c) for c in (basin.exterior.coords if basin.geom_type == "Polygon" else max(basin.geoms, key=lambda g: g.area).exterior.coords)]
    meta, _, _ = make_scene("rivanna-overview", west, north, SIZE, CELL_M, "Rivanna River basin (overview, 38 m)",
                            extra={"basin": {"huc8": "02080204", "area_km2": round(basin.area / 1e6, 1), "shareInSquare": 1.0}, "outline": outline})
    print(json.dumps({k: meta[k] for k in ("size", "cellSize_m", "northWest_m", "heightRange_m", "conditioning")}, indent=1))


if __name__ == "__main__":
    main()
