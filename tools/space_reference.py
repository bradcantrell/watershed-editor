"""Part 4 B3 reference: a Landlab SPACE run on the Doyles River scene (Shobe, Tucker and
Barnhart 2017, Geosci. Model Dev. 10, "The SPACE 1.0 model"; SpaceLargeScaleEroder) with linear
hillslope diffusion, scaled so the basin-average lowering matches the 10Be basin-average erosion
rates of the Virginia Blue Ridge (Duxbury et al. 2015, Am. J. Sci. 315: multilithology basins
3.0-16 m/Myr, mean about 10 m/Myr).

The pattern of lowering it gives (where the ground is lowered: channels against hillslopes) is
what our calibrated model is compared with in tools/compare_erosion.py.

Settings (all chosen unless cited):
- D8 flow routing (FlowAccumulator), runoff = annual rainfall 1.1 m/yr (as the model's clock).
- SPACE m = 0.5, n = 1 (stream power with discharge; Shobe et al. 2017 defaults), K_sed = 10 K_br
  (loose soil erodes faster than rock), H* = 0.5 m, phi 0.3, v_s 1, F_f 0.
- Soil 2 m everywhere at the start (as the model's SOIL_DEFAULT_THICKNESS_M); soil production 0.
- LinearDiffuser with D = 0.002 m2/yr (as the model's CREEP_DIFFUSIVITY_M2_PER_YR), deposit=True (conserving).
- No uplift: the run measures how fast today's landscape is worn down.
- K_br is scaled in proportion until the mean lowering over RUN_YEARS is within 10 % of TARGET.

Writes out/analysis/space-lowering.f32 (m, row 0 north) and out/analysis/space.json.
Usage: .venv/Scripts/python -I tools/space_reference.py   (CPU; several minutes per trial)
"""
import json
import time
from pathlib import Path

import numpy as np
from landlab import RasterModelGrid
from landlab.components import FlowAccumulator, LinearDiffuser, SpaceLargeScaleEroder

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "out" / "analysis"
TARGET_M_PER_YR = 10e-6        # 10 m/Myr (Duxbury et al. 2015)
RUN_YEARS = 20000              # yr; chosen: lowers the basin about 0.2 m, little change to the drainage
DT_YEARS = 500                 # yr; chosen
RUNOFF_M_PER_YR = 1.1          # m/yr; ANNUAL_RAINFALL_DEFAULT_MM
SOIL_M = 2.0
D_CREEP = 0.002
TRIALS = 6


def run(z, dx, k_br):
    n = z.shape[0]
    g = RasterModelGrid((n, n), xy_spacing=dx)
    topo = g.add_field("topographic__elevation", np.flipud(z).astype(float).ravel(), at="node")
    soil = g.add_field("soil__depth", np.full(n * n, SOIL_M), at="node")
    br = g.add_field("bedrock__elevation", topo - soil, at="node")
    g.at_node["water__unit_flux_in"] = np.full(n * n, RUNOFF_M_PER_YR)
    start = topo.copy()
    fa = FlowAccumulator(g, flow_director="FlowDirectorD8", runoff_rate=RUNOFF_M_PER_YR)
    sp = SpaceLargeScaleEroder(g, K_sed=10 * k_br, K_br=k_br, F_f=0.0, phi=0.3, H_star=0.5, v_s=1.0, m_sp=0.5, n_sp=1.0)
    ld = LinearDiffuser(g, linear_diffusivity=D_CREEP, deposit=True)   # deposit=False only removes material (not conserved); it inflated the first fit
    core = g.core_nodes
    for _ in range(int(RUN_YEARS / DT_YEARS)):
        fa.run_one_step()
        sp.run_one_step(dt=DT_YEARS)
        ld.run_one_step(DT_YEARS)
        soil[:] = np.maximum(topo - br, 0)   # diffusion moved the surface; keep soil = surface - bedrock
    low = start - topo
    rate = float(low[core].mean() / RUN_YEARS)
    return rate, np.flipud(low.reshape(n, n)).copy(), np.flipud(g.at_node["drainage_area"].reshape(n, n)).copy()


def main():
    n, dx = 1024, 10.0
    z = np.fromfile(ROOT / "scenes" / "rivanna-doyles" / "heights.f32", dtype="<f4").reshape(n, n)
    trials = []
    best = None
    kb = 3e-7   # first guess; chosen
    for k in range(TRIALS):
        t0 = time.time()
        rate, low, area = run(z, dx, kb)
        trials.append({"K_br": kb, "rate_m_per_Myr": round(rate * 1e6, 3), "wall_s": round(time.time() - t0)})
        print(trials[-1], flush=True)
        if best is None or abs(np.log(rate / TARGET_M_PER_YR)) < abs(np.log(best[1] / TARGET_M_PER_YR)):
            best = (kb, rate, low, area)
        if abs(rate / TARGET_M_PER_YR - 1) < 0.1:
            break
        kb *= float(np.clip(TARGET_M_PER_YR / max(rate, 1e-30), 0.01, 100))   # lowering grows about in proportion to K
    kb, rate, low, area = best
    OUT.mkdir(parents=True, exist_ok=True)
    low.astype("<f4").tofile(OUT / "space-lowering.f32")
    area.astype("<f4").tofile(OUT / "space-area.f32")
    (OUT / "space.json").write_text(json.dumps({"K_br": kb, "K_sed": 10 * kb, "rate_m_per_Myr": rate * 1e6, "run_years": RUN_YEARS, "dt_years": DT_YEARS,
                                                 "trials": trials, "landlab": __import__("landlab").__version__}, indent=2))
    print(f"K_br {kb:.3g}: {rate * 1e6:.2f} m/Myr")




def save_reference():
    """Check 29's reference: Landlab SPACE lowering and D8 drainage area on Doyles, averaged over
    4 x 4 cells (256 x 256, row 0 north), next to the scene."""
    import json as _j
    sp = _j.loads((OUT / "space.json").read_text())
    n, f = 1024, 4
    low = np.fromfile(OUT / "space-lowering.f32", dtype="<f4").reshape(n, n)
    area = np.fromfile(OUT / "space-area.f32", dtype="<f4").reshape(n, n)
    dst = ROOT / "scenes" / "rivanna-doyles"
    low.reshape(n // f, f, n // f, f).mean(axis=(1, 3)).astype("<f4").tofile(dst / "space-lowering-256.f32")
    area.reshape(n // f, f, n // f, f).max(axis=(1, 3)).astype("<f4").tofile(dst / "space-area-256.f32")
    (dst / "space-reference.json").write_text(_j.dumps({
        "source": f"Landlab {sp['landlab']} SpaceLargeScaleEroder + LinearDiffuser(deposit=True), D8 FlowAccumulator, on heights.f32 with 2 m soil; tools/space_reference.py",
        "K_br": sp["K_br"], "K_sed": sp["K_sed"], "run_years": sp["run_years"], "dt_years": sp["dt_years"], "rate_m_per_Myr": sp["rate_m_per_Myr"],
        "grid": n // f, "lowering": "space-lowering-256.f32 (m over run_years, mean of 4 x 4 cells)", "area": "space-area-256.f32 (m2, largest of 4 x 4 cells)"}, indent=2))


if __name__ == "__main__" and "--save-reference" in __import__("sys").argv:
    save_reference()


if __name__ == "__main__" and "--save-reference" not in __import__("sys").argv:
    main()
    save_reference()
