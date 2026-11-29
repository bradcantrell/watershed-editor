"""Part 4 B1: our steady-state flow on the Doyles River scene against Landlab's flow routing on
the same conditioned grid.

Ours: dev/analysis/doyles-steady.mjs, uniform rain r until steady; the water leaving each cell
(sum of its 8 pipes) divided by r is the area draining through that cell.
Landlab 2.11 (Hobley et al. 2017; Barnhart et al. 2020): FlowAccumulator with D8 (O'Callaghan
and Mark 1984), D-infinity (Tarboton 1997) and multiple-flow-direction routing (MFD, Freeman
1991 / Quinn et al. 1991 style, partitioned by slope), all perimeter nodes open.

Reports: discharge leaving through each edge; discharge at the main outlet; how well the stream
networks agree at two drainage-area thresholds (the share of one network within one cell of the
other, both ways); a map of the differences. Writes out/analysis/drainage.json and
out/analysis/drainage-*.png.

Usage: .venv/Scripts/python -I tools/compare_drainage.py
"""
import json
from pathlib import Path

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402
import numpy as np  # noqa: E402
from landlab import RasterModelGrid  # noqa: E402
from landlab.components import FlowAccumulator  # noqa: E402
from scipy.ndimage import maximum_filter  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "out" / "analysis"
THRESHOLDS_KM2 = [0.1, 1.0]    # stream = draining at least this much; chosen (0.1 km2 = 1000 cells: first-order channels in the Blue Ridge; 1 km2: main streams)
NEAR_CELLS = 1                 # agreement within this many cells; chosen


def landlab_area(z, dx, director):
    n = z.shape[0]
    g = RasterModelGrid((n, n), xy_spacing=dx)
    g.add_field("topographic__elevation", np.flipud(z).astype(float).ravel(), at="node")   # Landlab row 0 is south
    kw = {"diagonals": True} if director == "FlowDirectorMFD" else {}
    fa = FlowAccumulator(g, flow_director=director, **kw)
    fa.run_one_step()
    return np.flipud(g.at_node["drainage_area"].reshape(n, n)).copy()


def edges(a):
    # Water leaves through the edge cells; corners count once (on north or south).
    return {"north": float(a[0, :].sum()), "south": float(a[-1, :].sum()), "west": float(a[1:-1, 0].sum()), "east": float(a[1:-1, -1].sum())}


def agreement(a, b):
    near_b = maximum_filter(b, size=2 * NEAR_CELLS + 1)
    near_a = maximum_filter(a, size=2 * NEAR_CELLS + 1)
    return {"cellsLandlab": int(a.sum()), "cellsOurs": int(b.sum()),
            "landlabNearOurs": round(float((a & near_b).sum() / max(a.sum(), 1)), 3),
            "oursNearLandlab": round(float((b & near_a).sum() / max(b.sum(), 1)), 3)}


def hillshade(z, cell):
    gy, gx = np.gradient(z, cell)
    slope = np.arctan(np.hypot(gx, gy)); aspect = np.arctan2(-gx, gy)
    return np.clip(np.sin(np.radians(45)) * np.cos(slope) + np.cos(np.radians(45)) * np.sin(slope) * np.cos(np.radians(315) - aspect), 0, 1)


def main():
    meta = json.loads((OUT / "doyles-steady.json").read_text())
    scene = json.loads((ROOT / "scenes" / meta["scene"] / "scene.json").read_text())
    n, dx = meta["N"], meta["dx"]
    z = np.fromfile(ROOT / "scenes" / meta["scene"] / "heights.f32", dtype="<f4").reshape(n, n)
    q = np.fromfile(OUT / "doyles-steady-q.f32", dtype="<f4").reshape(n, n)
    r = meta["rain_mm_per_h"] * 1e-3 / 3600
    ours = q / r                      # m^2 draining through each cell
    total = n * n * dx * dx

    res = {"scene": meta["scene"], "rain_mm_per_h": meta["rain_mm_per_h"], "oursOutflowOverRain": round(meta["outflowOverRain"], 4),
           "landlab": __import__("landlab").__version__, "routing": {}}
    oe = {k: v / r / total for k, v in meta["discharge_m3_per_s"].items() if k != "total"}
    res["edgeShares"] = {"ours": {k: round(v, 3) for k, v in oe.items()}}
    areas = {}
    for name, director in [("D8", "FlowDirectorD8"), ("Dinf", "FlowDirectorDINF"), ("MFD", "FlowDirectorMFD")]:
        a = landlab_area(z, dx, director)
        areas[name] = a
        e = edges(a)
        res["edgeShares"][name] = {k: round(v / total, 3) for k, v in e.items()}
    # Main outlet: the edge cell with the most D8 drainage. Compare the discharge through the
    # edge cells within 10 cells of it (our flow spreads across a wide channel).
    a8 = areas["D8"]
    border = np.zeros_like(a8, bool); border[0, :] = border[-1, :] = border[:, 0] = border[:, -1] = True
    jo, io = np.unravel_index(np.argmax(np.where(border, a8, 0)), a8.shape)
    win = np.zeros_like(border); win[max(jo - 10, 0):jo + 11, max(io - 10, 0):io + 11] = True
    win &= border
    res["mainOutlet"] = {"cell": [int(io), int(jo)], "landlabD8_km2": round(float(a8[jo, io]) / 1e6, 2),
                         "landlabD8_window_km2": round(float(a8[win].sum()) / 1e6, 2),
                         "ours_window_km2": round(float(ours[win].sum()) / 1e6, 2),
                         "ours_window_m3_per_s": round(float(q[win].sum()), 2), "landlabD8_m3_per_s": round(float(a8[jo, io]) * r, 2),
                         "scene_basin_km2": scene.get("basin", {}).get("area_km2")}
    # Our streams two ways: (1) a cell's own discharge over the threshold; (2) the discharge
    # through the channel's cross-section (5 x 5 window sum / 5) over the threshold, on cells that
    # carry at least a fifth of it themselves (so the mask stays on the channel, not its banks).
    from scipy.ndimage import uniform_filter
    cs = uniform_filter(ours.astype(float), size=5, mode="nearest") * 5
    oursCs = {t: (cs >= t * 1e6) & (ours >= 0.2 * cs) for t in THRESHOLDS_KM2}
    for name, a in areas.items():
        res["routing"][name] = {}
        for t in THRESHOLDS_KM2:
            res["routing"][name][f"{t}km2"] = agreement(a >= t * 1e6, ours >= t * 1e6)
            res["routing"][name][f"{t}km2_crossSection"] = agreement(a >= t * 1e6, oursCs[t])
    # Agreement of drainage area along the Landlab D8 network (1 km2 and up): our area against D8's,
    # taking the largest of ours within one cell (our channels are often wider than one cell).
    m = a8 >= 1e6
    near = maximum_filter(ours, size=3)[m]
    ratio = near / a8[m]
    res["areaRatioOnD8Network_singleCell"] = {"median": round(float(np.median(ratio)), 3), "p10": round(float(np.percentile(ratio, 10)), 3), "p90": round(float(np.percentile(ratio, 90)), 3)}
    # Our channels are several cells wide, so one cell carries only part of the stream. The
    # discharge through a cross-section is estimated as the sum over a W x W window divided by W
    # (a stream crossing the window passes through about W cells along its length); compared
    # with the largest D8 area in the same window, at D8 stream cells away from confluences.
    from scipy.ndimage import uniform_filter
    for W in (5, 9):
        cross = uniform_filter(ours.astype(float), size=W, mode="nearest") * W * W / W
        big = maximum_filter(a8, size=W)
        lone = (maximum_filter(a8, size=W) - a8) < 0.1 * a8          # no larger stream nearby: not at a confluence
        mm = m & lone & ~border
        rr = cross[mm] / big[mm]
        res[f"areaRatioOnD8Network_crossSection{W}"] = {"cells": int(mm.sum()), "median": round(float(np.median(rr)), 3), "p10": round(float(np.percentile(rr, 10)), 3), "p90": round(float(np.percentile(rr, 90)), 3)}

    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "drainage.json").write_text(json.dumps(res, indent=2))
    # Reference for check 26: Landlab D8 stream masks (bits, row-major, row 0 north) and edge shares.
    import base64
    ref = {"source": f"Landlab {res['landlab']} FlowAccumulator, FlowDirectorD8, all perimeter nodes open, on scenes/{meta['scene']}/heights.f32",
           "made_by": "tools/compare_drainage.py", "edgeShares": res["edgeShares"]["D8"],
           "streams": {f"{t}": base64.b64encode(np.packbits((areas['D8'] >= t * 1e6).ravel()).tobytes()).decode() for t in THRESHOLDS_KM2}}
    (ROOT / "scenes" / meta["scene"] / "landlab-d8.json").write_text(json.dumps(ref))
    hs = hillshade(z, dx)
    ext = [0, n * dx / 1000, 0, n * dx / 1000]
    fig, axes = plt.subplots(1, 2, figsize=(16, 8.4), dpi=110)
    for ax, t in zip(axes, THRESHOLDS_KM2):
        a, b = areas["D8"] >= t * 1e6, oursCs[t]
        img = np.dstack([hs * 0.55 + 0.4] * 3)
        img[a & b] = [0.05, 0.05, 0.05]
        img[a & ~b] = [0.85, 0.1, 0.1]
        img[b & ~a] = [0.1, 0.35, 0.95]
        ax.imshow(img, extent=ext)
        g = res["routing"]["D8"][f"{t}km2_crossSection"]
        ax.set_title(f"streams draining >= {t} km2: black both, red Landlab D8 only, blue ours only\n"
                     f"Landlab within 1 cell of ours {g['landlabNearOurs'] * 100:.0f} %, ours within 1 cell of Landlab {g['oursNearLandlab'] * 100:.0f} %", fontsize=9)
        ax.set_xlabel("km east"); ax.set_ylabel("km north")
    fig.suptitle("Doyles River, 10 m: steady flow under uniform rain against Landlab D8 drainage area", fontsize=11)
    fig.tight_layout(); fig.savefig(OUT / "drainage-networks.png"); plt.close(fig)
    print(json.dumps(res, indent=1))


if __name__ == "__main__":
    main()
