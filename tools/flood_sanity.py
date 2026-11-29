"""Part 4 B2 sanity check: frame the Doyles River design-storm peak independently of Landlab,
with the rational method and two time-of-concentration formulas.

- Longest D8 flow path to the outlet cell (Landlab FlowAccumulator receivers) and its slope.
- Kirpich (1940, Civil Engineering 10(6)): tc [min] = 0.0078 L^0.77 S^-0.385, L in ft, S in ft/ft.
- NRCS lag (USDA NRCS 2010, National Engineering Handbook Part 630, ch. 15):
  lag [h] = l^0.8 (S + 1)^0.7 / (1900 Y^0.5), l in ft, S = 1000/CN - 10, Y mean basin slope in %;
  tc = lag / 0.6. CN = 100 here (no infiltration, as in the comparison runs; chosen).
- Rational method (Kuichling 1889; e.g. Chow, Maidment and Mays 1988, Applied Hydrology):
  Q = C i A with C = 1 (no losses). When the storm (D = 60 min) is shorter than tc, only part of the
  basin contributes at once; the peak is then about i A D / tc (a triangular-hydrograph estimate;
  chosen), and the full i A is an upper bound.
Writes out/analysis/flood-sanity.json.
Usage: .venv/Scripts/python -I tools/flood_sanity.py
"""
import json
from pathlib import Path

import numpy as np
from landlab import RasterModelGrid
from landlab.components import FlowAccumulator

ROOT = Path(__file__).resolve().parents[1]
FT = 3.28084


def main():
    flood = json.loads((ROOT / "out" / "analysis" / "flood.json").read_text())
    n, dx = 1024, 10.0
    z = np.fromfile(ROOT / "scenes" / "rivanna-doyles" / "heights.f32", dtype="<f4").reshape(n, n).astype(float)
    g = RasterModelGrid((n, n), xy_spacing=dx)
    g.add_field("topographic__elevation", np.flipud(z).ravel(), at="node")
    fa = FlowAccumulator(g, flow_director="FlowDirectorD8")
    fa.run_one_step()
    area = g.at_node["drainage_area"]
    rcv = g.at_node["flow__receiver_node"]
    # Outlet: the boundary node with the largest drainage area.
    b = g.boundary_nodes
    outlet = int(b[np.argmax(area[b])])
    # Basin nodes: those whose flow path reaches the outlet; walk receivers once per node with memo.
    reach = np.full(n * n, -1, np.int8)
    reach[outlet] = 1
    dist = np.zeros(n * n)   # flow-path length to the outlet (m)
    order = np.argsort(g.at_node["topographic__elevation"])
    elev = g.at_node["topographic__elevation"]
    for v in order:   # low to high: receivers are lower, so already known
        r = rcv[v]
        if v == outlet:
            continue
        if r == v:
            reach[v] = 0
            continue
        step = dx * (np.sqrt(2) if abs(r - v) not in (1, n) else 1.0)
        reach[v] = reach[r]
        dist[v] = dist[r] + step
    basin = reach == 1
    far = int(np.argmax(np.where(basin, dist, -1)))
    L = float(dist[far])
    S_path = float((elev[far] - elev[outlet]) / L)
    # Kirpich uses the main-channel slope; use the 85-10 slope along the longest path (USGS practice).
    path = [far]
    while path[-1] != outlet:
        path.append(int(rcv[path[-1]]))
    d = dist[path]
    e = elev[path]
    s8510 = float((np.interp(0.85 * L, d[::-1], e[::-1]) - np.interp(0.10 * L, d[::-1], e[::-1])) / (0.75 * L))
    A = float(area[outlet])
    gy, gx = np.gradient(np.flipud(elev.reshape(n, n)), dx)
    Y = float(np.hypot(gx, gy)[np.flipud(basin.reshape(n, n))].mean() * 100)
    tc_kirpich = 0.0078 * (L * FT) ** 0.77 * s8510 ** -0.385
    lag_h = (L * FT) ** 0.8 * (0 + 1) ** 0.7 / (1900 * Y ** 0.5)
    tc_nrcs = lag_h / 0.6 * 60
    i = flood["storm"]["depth_mm"] * 1e-3 / (flood["storm"]["duration_s"])
    D_min = flood["storm"]["duration_s"] / 60
    full = i * A
    res = {"basin_km2": round(A / 1e6, 2), "longestPath_km": round(L / 1000, 2), "slope85_10": round(s8510, 4), "pathSlope": round(S_path, 4),
           "meanBasinSlope_pct": round(Y, 1), "tc_Kirpich_min": round(tc_kirpich, 0), "tc_NRCS_min": round(tc_nrcs, 0),
           "rational_iA_upperBound_m3_per_s": round(full, 0),
           "rational_peak_m3_per_s": {f"tc {round(t)} min": round(full * min(1.0, D_min / t), 0) for t in (tc_kirpich, tc_nrcs)},
           "ours_theta0.6": flood["ours"]["0.6"], "landlab_theta0.8": flood["landlab"]["0.8"]}
    (ROOT / "out" / "analysis" / "flood-sanity.json").write_text(json.dumps(res, indent=2))
    print(json.dumps(res, indent=1))


if __name__ == "__main__":
    main()
