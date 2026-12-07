"""The visual study's sheet (decision 125): lays out the stills dev/study_sheet.mjs rendered.

Columns are the views (W1, W5, W2) and rows the looks (Venice, the cyanotype); the Prussian-blue
variant of W5 sits in a third row under its column. Each still keeps its own size (1920 px wide
for the study). Writes out/study/sheet.png, and out/study/costs.json with each look's cost a frame
(the median time to draw and read back a still with the look, against the editor's own look on the
same picture) and the annotation layer's (the median time to draw it onto the still).

Usage: .venv/Scripts/python -I tools/study_sheet.py out/study/manifest.json
"""
import json
import statistics
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent
FRAMES = ROOT / "out" / "frames"
VIEWS = {"w1": "W1  the leaf on the hillside, 1.2 km", "w5": "W5  the flood at its peak", "w2": "W2  time for water to reach the edge"}
LOOKS = {"venice": "Venice", "cyanotype": "cyanotype", "prussian": "cyanotype on Prussian blue"}
ROWS = ["venice", "cyanotype", "prussian"]
COLS = ["w1", "w5", "w2"]
GAP = 24          # px between stills; chosen
HEAD = 90         # px above the columns for their titles; chosen
SIDE = 520        # px left of the rows for their titles; chosen
FOOT = 56         # px under each still for its cost; chosen
PAPER = (24, 26, 28)
INK = (230, 232, 234)


def font(size):
    for name in ("arial.ttf", "DejaVuSans.ttf", "Helvetica.ttc"):
        try:
            return ImageFont.truetype(name, size)
        except OSError:
            pass
    return ImageFont.load_default(size=size)


def main(manifest_path):
    man = json.loads(Path(manifest_path).read_text())
    W, H = man["size"]
    stills, costs = {}, {}
    for s in man["shots"]:
        d = FRAMES / s["name"]
        side = json.loads((d / "shot.json").read_text())
        png = d / f"f{s['frame']:05d}.png"
        if not png.exists():
            raise SystemExit(f"{s['name']}: no frame {png.name}")
        stills[(s["view"], s["look"])] = Image.open(png).convert("RGB")
        entry = next((e for e in side["log"] if e["frame"] == s["frame"]), None)
        if not entry or "timing" not in entry:
            raise SystemExit(f"{s['name']}: its log has no timing for frame {s['frame']}")
        t = entry["timing"]
        costs[s["name"]] = {"view": s["view"], "look": s["look"], "lookMs": t["lookMs"], "plainMs": t["plainMs"],
                            "lookCostMs": round(t["lookMs"] - t["plainMs"], 2), "annotateMs": t["annotateMs"], "n": t["n"],
                            "flow": entry.get("flow"), "date": entry.get("date"), "drawn": entry.get("drawn"), "commit": side["commit"][:7], "dirty": side["dirty"]}
    rows = [r for r in ROWS if any((c, r) in stills for c in COLS)]
    sheet = Image.new("RGB", (SIDE + len(COLS) * W + (len(COLS) - 1) * GAP + GAP, HEAD + len(rows) * (H + FOOT + GAP)), PAPER)
    g = ImageDraw.Draw(sheet)
    big, small = font(44), font(30)
    for c, view in enumerate(COLS):
        g.text((SIDE + c * (W + GAP), HEAD - 64), VIEWS[view], fill=INK, font=big)
    for r, look in enumerate(rows):
        y = HEAD + r * (H + FOOT + GAP)
        g.text((24, y + 10), LOOKS[look], fill=INK, font=big)
        for c, view in enumerate(COLS):
            im = stills.get((view, look))
            if im is None:
                continue
            sheet.paste(im, (SIDE + c * (W + GAP), y))
            k = costs[f"study-{view}-{look}"]
            g.text((SIDE + c * (W + GAP), y + H + 10), f"{view.upper()}  look {k['lookCostMs']:+.1f} ms, labels {k['annotateMs']:.1f} ms", fill=(170, 175, 180), font=small)
    out = Path(manifest_path).parent
    sheet.save(out / "sheet.png")
    by_look = {}
    for k in costs.values():
        by_look.setdefault(k["look"], []).append(k)
    summary = {look: {"lookCostMs": round(statistics.median(e["lookCostMs"] for e in es), 2),
                      "annotateMs": round(statistics.median(e["annotateMs"] for e in es if e["annotateMs"] is not None), 2),
                      "plainMs": round(statistics.median(e["plainMs"] for e in es), 2)} for look, es in by_look.items()}
    (out / "costs.json").write_text(json.dumps({"size": [W, H], "note": "ms a still at this size, medians of n draws: lookMs with the look, plainMs the editor's own look on the same picture, "
                                                                       "both drawing and reading back the pixels; annotateMs the annotation layer drawn onto the still",
                                                "byLook": summary, "shots": costs}, indent=2))
    print(f"wrote {out / 'sheet.png'} ({sheet.width} x {sheet.height})")
    for look, s in summary.items():
        print(f"  {look:10} look {s['lookCostMs']:+.1f} ms a frame (the editor's own {s['plainMs']} ms), annotations {s['annotateMs']} ms")


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else str(ROOT / "out" / "study" / "manifest.json"))
