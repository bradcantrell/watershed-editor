"""Named landforms for the real scenes: the Geographic Names Information System's (GNIS) summits,
ridges, gaps and valleys (hollows, coves), from The National Map's geonames map service, layer 5
Landforms, fetched for each scene's square and put on the scene's grid: scenes/<name>/gnis-landforms.json.
Each name keeps its GNIS id, its feature class and its points (GNIS gives a valley two: its mouth,
then its head; a summit one, or more where the name covers several tops), with the grid cell under
each point. The scene.json gets a "gnisLandforms" entry with the source and date. The service's raw
replies are kept in data/raw/ (not tracked).

The labels in the map looks (decision 125) name ridges and peaks from these.

Usage: .venv/Scripts/python -I tools/gnis_landforms.py [name ...]   (default: rivanna-doyles rivanna-moormans)
"""
import json
import sys
from datetime import date
from pathlib import Path

import requests

ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / "data" / "raw"
SERVICE = "https://carto.nationalmap.gov/arcgis/rest/services/geonames/MapServer/5/query"
FIELDS = "gaz_id,gaz_name,gaz_featureclass,fcode,county_name"
CLASSES = ("Summit", "Ridge", "Gap", "Valley", "Range", "Flat", "Slope", "Cliff")   # GNIS feature classes kept
PAGE = 1000   # features a request; the service's maxRecordCount is 2000


def fetch(name, meta):
    raw = RAW / f"gnis-landforms-{name}.json"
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
            raise SystemExit(f"{name}: the GNIS geonames service failed ({r.status_code}): {json.dumps(d)[:300]}")
        feats += d["features"]
        if not d.get("exceededTransferLimit") and len(d["features"]) < PAGE:
            break
        offset += len(d["features"])
    RAW.mkdir(parents=True, exist_ok=True)
    raw.write_text(json.dumps(feats))
    return feats


def run(name):
    path = ROOT / "scenes" / name / "scene.json"
    meta = json.loads(path.read_text())
    n, dx = meta["size"], meta["cellSize_m"]
    west, north = meta["northWest_m"]
    by_id = {}
    for f in fetch(name, meta):
        a, g = f["attributes"], f.get("geometry") or {}
        if a["gaz_featureclass"] not in CLASSES:
            continue
        pts = g.get("points") or ([[g["x"], g["y"]]] if "x" in g else [])
        if a["gaz_id"] in by_id:   # one name listed once per county it touches
            continue
        cells = []
        for x, y in pts:
            i, j = int((x - west) // dx), int((north - y) // dx)
            cells.append([i, j] if 0 <= i < n and 0 <= j < n else None)
        if not any(cells):
            continue
        by_id[a["gaz_id"]] = {"id": a["gaz_id"], "name": a["gaz_name"], "class": a["gaz_featureclass"],
                              "points_m": [[round(x, 1), round(y, 1)] for x, y in pts], "cells": cells}
    items = sorted(by_id.values(), key=lambda e: (e["class"], e["name"]))
    out = path.parent / "gnis-landforms.json"
    out.write_text(json.dumps({"format": "GNIS landforms: points_m in the scene's CRS; cells [column from the west, row from the north] "
                                         "of each point, null where it falls outside the square. A valley's first point is its mouth, its second its head",
                               "landforms": items}, separators=(",", ":")) + "\n", newline="\n")
    entry = {
        "file": "gnis-landforms.json",
        "source": "Geographic Names Information System (USGS, The National Map), geonames map service, layer 5 Landforms: "
                  "gaz_id, gaz_name, gaz_featureclass; classes " + ", ".join(CLASSES) + "; fetched for the scene's square " + date.today().isoformat(),
    }
    # Added as the file's last key, as text, so the rest of scene.json keeps its layout (the spun
    # states' entry is written compact by dev/analysis/spin-scenes.mjs).
    if "gnisLandforms" in meta:
        raise SystemExit(f"{name}: scene.json already has gnisLandforms; remove it by hand to fetch again")
    body = path.read_text().rstrip()
    if not body.endswith("}"):
        raise SystemExit(f"{name}: scene.json does not end with a closing brace")
    block = json.dumps({"gnisLandforms": entry}, indent=2)[1:-1].strip("\n")
    path.write_text(body[:-1].rstrip() + ",\n" + block + "\n}\n", newline="\n")
    json.loads(path.read_text())   # still JSON
    counts = {c: sum(1 for e in items if e["class"] == c) for c in CLASSES}
    print(f"{name}: {len(items)} landforms {counts}")
    for e in items:
        if e["class"] in ("Summit", "Ridge", "Gap"):
            print(f"  {e['class']:7} {e['name']}")


if __name__ == "__main__":
    for n in sys.argv[1:] or ["rivanna-doyles", "rivanna-moormans"]:
        run(n)
