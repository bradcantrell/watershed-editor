"""Rebuild the heights of scenes from their tracked scene.json (corner, size, cell size), for
scenes whose heights are too big to track (the 2048 Moormans scene, 16.8 MB). Needs
data/raw from tools/rivanna_fetch.py. Fails if the rebuilt grid's range differs from the one
recorded, so a changed DEM or importer cannot slip through.

Usage: .venv/Scripts/python -I tools/rivanna_scenes.py [name ...]   (default: rivanna-moormans)
"""
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from rivanna_import import ROOT, make_scene  # noqa: E402


def rebuild(name):
    path = ROOT / "scenes" / name / "scene.json"
    old = json.loads(path.read_text())
    keep = {k: old[k] for k in ("basin", "outline") if k in old}
    west, north = old["northWest_m"]
    meta, _, _ = make_scene(name, west, north, old["size"], old["cellSize_m"], old["title"], extra=keep)
    if [round(v, 3) for v in meta["heightRange_m"]] != [round(v, 3) for v in old["heightRange_m"]]:
        raise SystemExit(f"{name}: rebuilt height range {meta['heightRange_m']} differs from the recorded {old['heightRange_m']}")
    print(f"{name}: rebuilt {meta['size']} x {meta['size']}, {meta['heightRange_m'][0]:.1f}..{meta['heightRange_m'][1]:.1f} m")


if __name__ == "__main__":
    for n in sys.argv[1:] or ["rivanna-moormans"]:
        rebuild(n)
