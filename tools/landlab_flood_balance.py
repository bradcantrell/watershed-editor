"""Water balance of Landlab's OverlandFlow on the Doyles River design storm (part 4 B2): rain on
the core nodes, against the water left on the map plus everything that flowed out through the
boundary links, integrated over the run. Settings as tools/compare_flood.py (theta 0.8).
Writes out/analysis/flood-landlab-balance.json.
Usage: .venv/Scripts/python -I tools/landlab_flood_balance.py
"""
import json
from pathlib import Path

import numpy as np
from landlab import RasterModelGrid
from landlab.components import OverlandFlow

ROOT = Path(__file__).resolve().parents[1]
n, dx, total_s, storm_s, depth = 1024, 10.0, 8 * 3600, 3600, 0.036
z = np.fromfile(ROOT / "scenes" / "rivanna-doyles" / "heights.f32", dtype="<f4").reshape(n, n)
g = RasterModelGrid((n, n), xy_spacing=dx)
g.add_field("topographic__elevation", np.flipud(z).astype(float).ravel(), at="node")
h = g.add_zeros("surface_water__depth", at="node"); h[:] = 1e-5
of = OverlandFlow(g, mannings_n=0.035, theta=0.8, steep_slopes=True, rainfall_intensity=depth / storm_s)
core = g.core_nodes
bnd = set(g.boundary_nodes.tolist())
heads, tails = g.node_at_link_head, g.node_at_link_tail
# Links joining a core node to a boundary node; sign +1 when flow toward the head leaves the map.
blinks, sign = [], []
for l in range(g.number_of_links):
    a, b = int(tails[l]), int(heads[l])
    if (a in bnd) != (b in bnd):
        blinks.append(l); sign.append(1 if b in bnd else -1)
blinks, sign = np.array(blinks), np.array(sign)
q = g.at_link["surface_water__discharge"]
start = float(h[core].sum() * dx * dx)
t, out, rain_in = 0.0, 0.0, 0.0
while t < total_s - 1e-6:
    raining = t < storm_s - 1e-6
    of.rainfall_intensity = depth / storm_s if raining else 0.0
    dt = min(of.calc_time_step(), 10.0, (storm_s - t) if raining else 10.0)
    of.overland_flow(dt=dt)
    out += float((q[blinks] * sign).sum() * dx * dt)
    if raining:
        rain_in += depth / storm_s * dt * len(core) * dx * dx
    t += dt
end = float(h[core].sum() * dx * dx)
res = {"rain_in_m3": rain_in, "stored_start_m3": start, "stored_end_m3": end, "out_m3": out,
       "residual_m3": end - start + out - rain_in, "residualFraction": (end - start + out - rain_in) / rain_in}
(ROOT / "out" / "analysis" / "flood-landlab-balance.json").write_text(json.dumps(res, indent=2))
print(json.dumps(res, indent=1))
