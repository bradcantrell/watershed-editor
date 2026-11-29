"""Part 4 B3: the pattern of lowering in our calibrated model against Landlab SPACE on the Doyles
River scene, and how much of the hillslope change is creep.

Inputs (out/analysis/): ours-lowering-<c>.f32 and ours-lowering-<c>-nocreep.f32 with
ours-erosion.json (dev/analysis/doyles-erosion.mjs), space-lowering.f32, space-area.f32 and
space.json (tools/space_reference.py). Lowering is turned into a rate (m/Myr) with each run's
years, so runs of different length compare.

Measures (chosen): basin-average rate; where the erosion happens (share of the lowering in
channels, drainage area >= 0.1 km2, against hillslopes); median rate in bins of drainage area for
both models and the rank correlation of the two curves; the rank correlation cell by cell after
smoothing over 5 x 5 cells; on hillslopes, the share of the change that creep makes.
Writes out/analysis/erosion-compare.json and erosion-compare.png.

Usage: .venv/Scripts/python -I tools/compare_erosion.py <capacity coefficient>
"""
import json
import sys
from pathlib import Path

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402
import numpy as np  # noqa: E402
from scipy.ndimage import uniform_filter  # noqa: E402
from scipy.stats import spearmanr  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
A = ROOT / "out" / "analysis"
CHANNEL_KM2 = 0.1
BORDER = 5


def load(name, n=1024):
    return np.fromfile(A / name, dtype="<f4").reshape(n, n).astype(float)


def main():
    c = sys.argv[1]
    sp = json.loads((A / "space.json").read_text())
    if c.startswith("lt-"):   # long-term mode run (dev/analysis/doyles-longterm.mjs), no creep-free twin
        years = sp["run_years"]
        ours = load(f"lt-lowering-{c[3:]}.f32") / years * 1e6
        noc = ours.copy()
        runs = {c: {"years": years}}
    else:
        runs = json.loads((A / "ours-erosion.json").read_text())
        ours = load(f"ours-lowering-{c}.f32") / runs[c]["years"] * 1e6
        noc = load(f"ours-lowering-{c}-nocreep.f32") / runs[f"{c}-nocreep"]["years"] * 1e6
    space = load("space-lowering.f32") / sp["run_years"] * 1e6
    area = load("space-area.f32")
    m = np.zeros_like(area, bool); m[BORDER:-BORDER, BORDER:-BORDER] = True
    ch = m & (area >= CHANNEL_KM2 * 1e6)
    hs = m & (area < CHANNEL_KM2 * 1e6)

    def where(x):
        pos = np.maximum(x, 0)
        return {"channels": round(float(pos[ch].sum() / pos[m].sum()), 3), "hillslopes": round(float(pos[hs].sum() / pos[m].sum()), 3)}

    bins = np.logspace(2, 8, 25)
    k = np.digitize(area, bins)
    curve_o, curve_s, centres = [], [], []
    for b in range(1, len(bins)):
        sel = m & (k == b)
        if sel.sum() >= 50:
            curve_o.append(float(np.median(ours[sel]))); curve_s.append(float(np.median(space[sel]))); centres.append(float(np.sqrt(bins[b - 1] * bins[b])))
    so, ss = uniform_filter(ours, 5), uniform_filter(space, 5)
    creep = ours - noc
    res = {
        "run": c,
        "basinRate_m_per_Myr": {"ours": round(float(ours.mean()), 2), "space": round(float(space.mean()), 2), "target_Duxbury2015": "10 (3.0-16)",
                                "ours_interior": round(float(ours[m].mean()), 2), "space_interior": round(float(space[m].mean()), 2),
                                "space_border": round(float(space[~m].mean()), 2), "ours_border": round(float(ours[~m].mean()), 2)},
        "erosionWhere": {"ours": where(ours), "space": where(space), "cellsInChannels": round(float(ch.sum() / m.sum()), 3)},
        "rateByDrainageArea_rank": round(float(spearmanr(curve_o, curve_s).statistic), 3),
        "cellByCell_rank_5x5": round(float(spearmanr(so[m].ravel(), ss[m].ravel()).statistic), 3),
        "hillslopes": {"meanAbsChange_m_per_Myr": round(float(np.abs(ours[hs]).mean()), 1),
                       "creepMeanAbs_m_per_Myr": round(float(np.abs(creep[hs]).mean()), 2),
                       "creepShare": round(float(np.abs(creep[hs]).mean() / np.abs(ours[hs]).mean()), 4),
                       "space_meanAbs_m_per_Myr": round(float(np.abs(space[hs]).mean()), 2)},
        "years": {"ours": runs[c]["years"], "space": sp["run_years"]},
        "curve": {"area_m2": centres, "ours": curve_o, "space": curve_s},
    }
    (A / f"erosion-compare-{c}.json").write_text(json.dumps(res, indent=2))
    fig, ax = plt.subplots(1, 4, figsize=(22, 5.6), dpi=100)
    lim = np.percentile(np.abs(space[m]), 99)
    for a, data, title in ((ax[0], so, f"ours (capacity {c} s/m), smoothed 5x5"), (ax[1], ss, "Landlab SPACE, smoothed 5x5"), (ax[2], uniform_filter(creep, 5), "ours: change made by creep")):
        im = a.imshow(data, cmap="PiYG_r", vmin=-lim, vmax=lim)
        a.set_title(title + "\nlowering, m/Myr (pink lowered, green raised)", fontsize=9); a.axis("off")
        fig.colorbar(im, ax=a, shrink=0.7)
    ax[3].loglog(centres, np.maximum(curve_o, 1e-3), "o-", color="#d0306a", label="ours")
    ax[3].loglog(centres, np.maximum(curve_s, 1e-3), "s-", color="#1060c0", label="SPACE")
    ax[3].axvline(CHANNEL_KM2 * 1e6, color="0.6", ls=":")
    ax[3].set_xlabel("drainage area (m2)"); ax[3].set_ylabel("median lowering (m/Myr)"); ax[3].legend(); ax[3].grid(alpha=0.3)
    ax[3].set_title(f"rank correlation of the curves {res['rateByDrainageArea_rank']}", fontsize=9)
    fig.tight_layout(); fig.savefig(A / f"erosion-compare-{c}.png"); plt.close(fig)
    print(json.dumps({k: v for k, v in res.items() if k != "curve"}, indent=1))


if __name__ == "__main__":
    main()
