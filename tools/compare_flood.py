"""Part 4 B2: the outlet hydrograph of a design storm on the Doyles River scene, ours against
Landlab's OverlandFlow (de Almeida et al. 2012; Adams et al. 2017, Geosci. Model Dev. 10).

Ours: dev/analysis/doyles-flood.mjs (theta 0.6, 0.7, 0.8). Landlab 2.11 OverlandFlow on the
same conditioned grid: theta 0.8 (its default) and 0.6, Manning n 0.035 (as ours),
steep_slopes=True (Adams et al. 2017: needed on slopes like the Blue Ridge's), alpha 0.7,
time step min(CFL, 10 s) (chosen; its first CFL step is 500 s on a dry map). Same storm: 36 mm
in one hour over the whole map, then dry to 8 hours. Outlet: water leaving through the south
boundary at columns 720-751 (Landlab: the links into the boundary nodes).

Writes out/analysis/flood.json and out/analysis/flood-hydrographs.png.
Usage: .venv/Scripts/python -I tools/compare_flood.py   (about 10 min per Landlab run, CPU)
"""
import json
import time
from pathlib import Path

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402
import numpy as np  # noqa: E402
from landlab import RasterModelGrid  # noqa: E402
from landlab.components import OverlandFlow  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "out" / "analysis"
MAX_DT_S = 10.0


def landlab_run(z, dx, theta, storm, total_s, sample_s, cols):
    n = z.shape[0]
    g = RasterModelGrid((n, n), xy_spacing=dx)
    g.add_field("topographic__elevation", np.flipud(z).astype(float).ravel(), at="node")
    g.add_zeros("surface_water__depth", at="node")
    g.at_node["surface_water__depth"][:] = 1e-5
    of = OverlandFlow(g, mannings_n=0.035, theta=theta, steep_slopes=True, rainfall_intensity=storm["depth_mm"] * 1e-3 / storm["duration_s"])
    # Vertical links from row 1 (core) down to row 0 (the south boundary) at the outlet columns.
    south_links = np.array([g.links_at_node[(0 * n) + c][1] for c in cols])   # link 1 of a node = its north link
    q_unit = g.at_link["surface_water__discharge"]
    t, next_sample, out, t0, raining = 0.0, sample_s, [], time.time(), True
    while t < total_s - 1e-6:
        if raining and t >= storm["duration_s"] - 1e-6:
            of.rainfall_intensity = 0.0
            raining = False
        dt = min(of.calc_time_step(), MAX_DT_S, next_sample - t, storm["duration_s"] - t if raining else MAX_DT_S)
        of.overland_flow(dt=dt)
        t += dt
        if t >= next_sample - 1e-6:
            out.append(float(-q_unit[south_links].sum() * dx))   # negative = southward
            next_sample += sample_s
    return out, time.time() - t0


def stats(q, sample_s):
    q = np.asarray(q)
    k = int(np.argmax(q))
    return {"peak_m3_per_s": round(float(q[k]), 1), "timeToPeak_min": round((k + 1) * sample_s / 60, 1), "volume_m3": round(float(q.sum() * sample_s))}


def main():
    ours = json.loads((OUT / "doyles-flood-ours.json").read_text())
    n, dx = 1024, 10.0
    z = np.fromfile(ROOT / "scenes" / "rivanna-doyles" / "heights.f32", dtype="<f4").reshape(n, n)
    cols = list(range(ours["outletCells"][0], ours["outletCells"][1] + 1))
    res = {"storm": ours["storm"], "outletColumns": ours["outletCells"], "ours": {}, "landlab": {}}
    for th, r in ours["runs"].items():
        res["ours"][th] = stats(r["q"], ours["sample_s"])
    hyd = {}
    for th in (0.8, 0.6):
        q, wall = landlab_run(z, dx, th, ours["storm"], ours["total_s"], ours["sample_s"], cols)
        hyd[th] = q
        res["landlab"][str(th)] = {**stats(q, ours["sample_s"]), "wall_s": round(wall)}
        print(f"Landlab theta {th}: {res['landlab'][str(th)]}", flush=True)
    res["landlab_version"] = __import__("landlab").__version__
    (OUT / "flood.json").write_text(json.dumps(res, indent=2))
    (OUT / "flood-landlab.json").write_text(json.dumps({str(k): v for k, v in hyd.items()}))
    tm = np.arange(1, len(ours["runs"]["0.6"]["q"]) + 1) * ours["sample_s"] / 60
    fig, ax = plt.subplots(figsize=(10, 5.5), dpi=120)
    for th, col in (("0.6", "#d0306a"), ("0.7", "#e07a10"), ("0.8", "#8a5a00")):
        ax.plot(tm, ours["runs"][th]["q"], color=col, lw=1.6, label=f"ours, theta {th}")
    for th, ls in ((0.8, "-"), (0.6, "--")):
        ax.plot(tm, hyd[th], color="#1060c0", ls=ls, lw=1.6, label=f"Landlab OverlandFlow, theta {th}")
    ax.axvspan(0, ours["storm"]["duration_s"] / 60, color="0.9", zorder=0, label="rain (36 mm in 1 h)")
    ax.set_xlabel("minutes"); ax.set_ylabel("discharge at the Doyles River outlet (m3/s)")
    ax.set_title("2-year 1-hour storm (NOAA Atlas 14), Doyles River at 10 m, no infiltration", fontsize=10)
    ax.legend(fontsize=8); ax.grid(alpha=0.3)
    fig.tight_layout(); fig.savefig(OUT / "flood-hydrographs.png"); plt.close(fig)
    print(json.dumps(res, indent=1))


if __name__ == "__main__":
    main()
