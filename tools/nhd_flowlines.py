"""Stream lines for the real scenes: NHDPlus High Resolution's network flowlines (USGS, The National
Map, NHDPlus_HR map service, layer 3 NetworkNHDFlowline), fetched for each scene's square and put on
the scene's grid: scenes/<name>/nhd-flowlines.json. Each flowline keeps its NHDPlus ID, its GNIS
name, NHDPlus's Strahler order (StreamOrde), its total drainage area (TotDASqKm) and its feature type, and
the grid cells its line passes through, in order downstream (each cell once). The scene.json gets an
"nhdFlowlines" entry with the source. The service's raw replies are kept in data/raw/ (not tracked).

Stage 4 part 2 compares the model's stream orders and network density with these (check 85); part 3
takes the names from them.

With --min-order the lines left out can carry a river on: where it divides, a side channel's own line
goes on along lines of order 1 or 2 until it is back in the river. So the lines on NHDPlus's main way
down (DnHydroseq) from any line already kept are fetched too, whatever their order, until each is back
among the kept ones or off the square (open item 59).

Usage: .venv/Scripts/python -I tools/nhd_flowlines.py [--min-order=N] [--raw-only] [name ...]   (default: rivanna-doyles rivanna-moormans;
--min-order keeps Strahler order N and over, for a large square such as rivanna-overview; --raw-only
fetches the service's replies into data/raw/ for tools/nhd_beds.py and leaves the scene as it is)
"""
import json
import sys
import time
from datetime import date
from pathlib import Path

import numpy as np
import requests

ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / "data" / "raw"
SERVICE = "https://hydro.nationalmap.gov/arcgis/rest/services/NHDPlus_HR/MapServer/3/query"
FIELDS = ("nhdplusid,gnis_name,streamorde,totdasqkm,ftype,fcode,lengthkm,"   # fcode: 46006 perennial, 46003 intermittent, 55800 artificial path
          "hydroseq,dnhydroseq,divergence,streamcalc,divdasqkm")   # the way down NHDPlus's main path, and what a line drains where rivers divide: divdasqkm gives the main path all of it, a side channel only its own; streamcalc 0 on a side channel
PAGE = 1000   # features a request; the service's maxRecordCount is 2000
RETRIES = 4   # tries a page before giving up
FOLLOW_AT_ONCE = 300   # lines asked for by number in one request; chosen
FOLLOW_ROUNDS = 50     # lines down a side channel before it must be back in its river or off the square; chosen (the longest on the overview is printed)


def ask(name, params):
    """One request to the service, tried again where it answers with an error page."""
    for attempt in range(RETRIES):
        r = requests.post(SERVICE, data={"f": "json", "outFields": FIELDS, "returnGeometry": "true", **params}, timeout=300)
        try:
            d = r.json()
            break
        except ValueError:   # the service sometimes answers a large square with an error page
            if attempt == RETRIES - 1:
                raise SystemExit(f"{name}: the NHDPlus HR service did not answer in JSON ({r.status_code}): {r.text[:300]}")
            time.sleep(10 * (attempt + 1))
    if "error" in d or r.status_code != 200:
        raise SystemExit(f"{name}: the NHDPlus HR service failed ({r.status_code}): {json.dumps(d)[:300]}")
    return d


def follow_down(name, feats, box, epsg):
    """The lines missing on the main way down from the kept ones, until each is back among them or off the square."""
    west, south, east, north = box
    have = {f["attributes"]["hydroseq"] for f in feats}
    off = set()   # lines asked for that do not touch the square: the river has left it
    added = []
    for rnd in range(1, FOLLOW_ROUNDS + 1):
        need = sorted({f["attributes"]["dnhydroseq"] for f in feats + added} - have - off - {0, None})   # 0: a line that ends for good
        if not need:
            print(f"{name}: {len(added)} lines of lower order fetched on the way down, the longest chain {rnd - 1} lines or fewer; {len(off)} next lines lie off the square")
            return added
        got = []
        for q in range(0, len(need), FOLLOW_AT_ONCE):
            got += ask(name, {"where": "hydroseq IN (%s)" % ",".join(str(int(h)) for h in need[q:q + FOLLOW_AT_ONCE]), "outSR": epsg})["features"]
        missing = set(need) - {f["attributes"]["hydroseq"] for f in got}
        if missing:
            raise SystemExit(f"{name}: the service has no line for {len(missing)} of the next lines down, e.g. {sorted(missing)[:3]}")
        for f in got:
            p = np.concatenate([np.asarray(q, dtype=float)[:, :2] for q in f["geometry"]["paths"]])
            if p[:, 0].max() < west or p[:, 0].min() > east or p[:, 1].max() < south or p[:, 1].min() > north:
                off.add(f["attributes"]["hydroseq"])
            else:
                have.add(f["attributes"]["hydroseq"]); added.append(f)
    raise SystemExit(f"{name}: still following lines down after {FOLLOW_ROUNDS} rounds")


def fetch(name, meta, min_order=1):
    raw = RAW / (f"nhd-flowlines-{name}.json" if min_order <= 1 else f"nhd-flowlines-{name}-order{min_order}.json")
    if raw.exists():
        feats = json.loads(raw.read_text())
        if min_order > 1 and "dnhydroseq" not in feats[0]["attributes"]:
            raise SystemExit(f"{name}: {raw.name} was fetched before the ways down were; move it away to fetch again")
        return feats
    west, north = meta["northWest_m"]
    L = meta["size"] * meta["cellSize_m"]
    epsg = int(meta["crs"].split(":")[1])
    feats, offset = [], 0
    while True:
        params = {"where": "1=1" if min_order <= 1 else f"streamorde >= {min_order}",
                  "geometry": json.dumps({"xmin": west, "ymin": north - L, "xmax": west + L, "ymax": north}),
                  "geometryType": "esriGeometryEnvelope", "inSR": epsg, "outSR": epsg, "spatialRel": "esriSpatialRelIntersects",
                  "resultOffset": offset, "resultRecordCount": PAGE, "orderByFields": "OBJECTID"}
        d = ask(name, params)
        feats += d["features"]
        if not d.get("exceededTransferLimit") and len(d["features"]) < PAGE:
            break
        offset += len(d["features"])
    if min_order > 1:
        feats += follow_down(name, feats, (west, north - L, west + L, north), epsg)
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


def run(name, min_order=1):
    path = ROOT / "scenes" / name / "scene.json"
    meta = json.loads(path.read_text())
    if "nhdFlowlines" in meta:
        raise SystemExit(f"{name}: scene.json already has nhdFlowlines; remove it by hand to fetch again")
    lines = []
    for f in fetch(name, meta, min_order):
        a, g = f["attributes"], f.get("geometry") or {}
        cells = cells_of(g.get("paths", []), meta)
        if not cells:
            continue
        lines.append({"id": str(a["nhdplusid"]), "name": a["gnis_name"] or None, "order": a["streamorde"], "areaKm2": a["totdasqkm"],
                      "ftype": a["ftype"], "fcode": a["fcode"], "cells": [c for ij in cells for c in ij]})
    lines.sort(key=lambda l: l["id"])
    out = path.parent / "nhd-flowlines.json"
    out.write_text(json.dumps({"format": "flowlines with grid cells [i0, j0, i1, j1, ...] (column from the west, row from the north), in line order",
                               "lines": lines}, separators=(",", ":")) + "\n", newline="\n")
    entry = {
        "file": "nhd-flowlines.json",
        "source": "NHDPlus High Resolution (USGS, The National Map), NHDPlus_HR map service, layer 3 NetworkNHDFlowline: "
                  "nhdplusid, gnis_name, streamorde (Strahler), totdasqkm, ftype, fcode; fetched for the scene's square " + date.today().isoformat()
                  + (f"; Strahler order {min_order} and over, and the lines on the main way down from them" if min_order > 1 else ""),
        "toGrid": "each line's cells sampled every fifth of a cell along it",
    }
    # Added as the file's last key, as text, so the rest of scene.json keeps its layout (as
    # tools/gnis_landforms.py; the spun states' entry is written compact by dev/analysis/spin-scenes.mjs).
    body = path.read_text().rstrip()
    if not body.endswith("}"):
        raise SystemExit(f"{name}: scene.json does not end with a closing brace")
    block = json.dumps({"nhdFlowlines": entry}, indent=2)[1:-1].strip("\n")
    path.write_text(body[:-1].rstrip() + ",\n" + block + "\n}\n", newline="\n")
    json.loads(path.read_text())   # still JSON
    named = sorted({l["name"] for l in lines if l["name"]})
    print(f"{name}: {len(lines)} flowlines, {sum(len(l['cells']) // 2 for l in lines)} cells, orders "
          f"{dict(sorted({o: sum(1 for l in lines if l['order'] == o) for o in {l['order'] for l in lines}}.items()))}, named: {', '.join(named)}")


if __name__ == "__main__":
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    min_order = next((int(a.split("=", 1)[1]) for a in sys.argv[1:] if a.startswith("--min-order=")), 1)
    for n in args or ["rivanna-doyles", "rivanna-moormans"]:
        if "--raw-only" in sys.argv[1:]:
            fetch(n, json.loads((ROOT / "scenes" / n / "scene.json").read_text()), min_order)
        else:
            run(n, min_order)
