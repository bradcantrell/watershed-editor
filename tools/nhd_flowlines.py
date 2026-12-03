"""Stream lines for the real scenes: NHDPlus High Resolution's network flowlines (USGS, The National
Map, NHDPlus_HR map service, layer 3 NetworkNHDFlowline), fetched for each scene's square and put on
the scene's grid: scenes/<name>/nhd-flowlines.json. Each flowline keeps its NHDPlus ID, its GNIS
name, NHDPlus's Strahler order (StreamOrde), its total drainage area (TotDASqKm) and its feature type, and
the grid cells its line passes through, in order downstream (each cell once). The scene.json gets an
"nhdFlowlines" entry with the source. The service's raw replies are kept in data/raw/ (not tracked).

Stage 4 part 2 compares the model's stream orders and network density with these (check 85); part 3
takes the names from them.

Usage: .venv/Scripts/python -I tools/nhd_flowlines.py [name ...]   (default: rivanna-doyles rivanna-moormans)
"""
import json
import sys
from datetime import date
from pathlib import Path

import numpy as np
import requests

ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / "data" / "raw"
SERVICE = "https://hydro.nationalmap.gov/arcgis/rest/services/NHDPlus_HR/MapServer/3/query"
FIELDS = "nhdplusid,gnis_name,streamorde,totdasqkm,ftype,lengthkm"
PAGE = 1000   # features a request; the service's maxRecordCount is 2000


def fetch(name, meta):
    raw = RAW / f"nhd-flowlines-{name}.json"
    if raw.exists():
        return json.loads(raw.read_text())
    west, north = meta["northWest_m"]
    L = meta["size"] * meta["cellSize_m"]
    epsg = int(meta["crs"].split(":")[1])
    feats, offset = [], 0
    while True:
        params = {"f": "json", "where": "1=1", "outFields": FIELDS, "returnGeometry": "true",
                  "geometry": json.dumps({"xmin": west, "ymin": north - L, "xmax": west + L, "ymax": north}),
                  "geometryType": "esriGeometryEnvelope", "inSR": epsg, "outSR": epsg, "spatialRel": "esriSpatialRelIntersects",
                  "resultOffset": offset, "resultRecordCount": PAGE, "orderByFields": "OBJECTID"}
        r = requests.get(SERVICE, params=params, timeout=300)
        d = r.json()
        if "error" in d or r.status_code != 200:
            raise SystemExit(f"{name}: the NHDPlus HR service failed ({r.status_code}): {json.dumps(d)[:300]}")
        feats += d["features"]
        if not d.get("exceededTransferLimit") and len(d["features"]) < PAGE:
            break
        offset += len(d["features"])
    RAW.mkdir(parents=True, exist_ok=True)
    raw.write_text(json.dumps(feats))
    return feats


def cells_of(paths, meta):
    """The grid cells a polyline passes through, in its order, each once (sampled every fifth of a cell)."""
    n, dx = meta["size"], meta["cellSize_m"]
    west, north = meta["northWest_m"]
    out, seen = [], set()
    for path in paths:
        p = np.asarray(path, dtype=float)[:, :2]
        for a, b in zip(p[:-1], p[1:]):
            steps = max(1, int(np.ceil(np.hypot(*(b - a)) / (dx / 5))))
            for t in np.arange(steps + 1) / steps:
                x, y = a + (b - a) * t
                i, j = int(np.floor((x - west) / dx)), int(np.floor((north - y) / dx))
                if 0 <= i < n and 0 <= j < n and (i, j) not in seen:
                    seen.add((i, j)); out.append((i, j))
    return out


def run(name):
    path = ROOT / "scenes" / name / "scene.json"
    meta = json.loads(path.read_text())
    lines = []
    for f in fetch(name, meta):
        a, g = f["attributes"], f.get("geometry") or {}
        cells = cells_of(g.get("paths", []), meta)
        if not cells:
            continue
        lines.append({"id": str(a["nhdplusid"]), "name": a["gnis_name"] or None, "order": a["streamorde"], "areaKm2": a["totdasqkm"],
                      "ftype": a["ftype"], "cells": [c for ij in cells for c in ij]})
    lines.sort(key=lambda l: l["id"])
    out = path.parent / "nhd-flowlines.json"
    out.write_text(json.dumps({"format": "flowlines with grid cells [i0, j0, i1, j1, ...] (column from the west, row from the north), in line order",
                               "lines": lines}, separators=(",", ":")) + "\n", newline="\n")
    meta["nhdFlowlines"] = {
        "file": "nhd-flowlines.json",
        "source": "NHDPlus High Resolution (USGS, The National Map), NHDPlus_HR map service, layer 3 NetworkNHDFlowline: "
                  "nhdplusid, gnis_name, streamorde (Strahler), totdasqkm, ftype; fetched for the scene's square " + date.today().isoformat(),
        "toGrid": "each line's cells sampled every fifth of a cell along it",
    }
    path.write_text(json.dumps(meta, indent=2) + "\n", newline="\n")
    named = sorted({l["name"] for l in lines if l["name"]})
    print(f"{name}: {len(lines)} flowlines, {sum(len(l['cells']) // 2 for l in lines)} cells, orders "
          f"{dict(sorted({o: sum(1 for l in lines if l['order'] == o) for o in {l['order'] for l in lines}}.items()))}, named: {', '.join(named)}")


if __name__ == "__main__":
    for n in sys.argv[1:] or ["rivanna-doyles", "rivanna-moormans"]:
        run(n)
