"""Maps for the Rivanna headwater candidates (out/candidates/*-map.png) and an overview of the
whole basin with every candidate's square (out/candidates/overview-map.png).

Usage: .venv/Scripts/python -I tools/rivanna_maps.py   (after tools/rivanna_candidates.py)
"""
import json
from pathlib import Path

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402
import numpy as np  # noqa: E402
import rasterio  # noqa: E402
from pyproj import Transformer  # noqa: E402
from shapely.geometry import shape  # noqa: E402
from shapely.ops import transform  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
RAW = ROOT / "data" / "raw"
OUT = ROOT / "out" / "candidates"


def hillshade(z, cell, az=315, alt=45):
    gy, gx = np.gradient(z, cell)
    slope = np.arctan(np.hypot(gx, gy))
    aspect = np.arctan2(-gx, gy)
    a, b = np.radians(az), np.radians(alt)
    return np.clip(np.sin(b) * np.cos(slope) + np.cos(b) * np.sin(slope) * np.cos(a - aspect), 0, 1)


def outline(ax, geom, **kw):
    for g in (geom.geoms if geom.geom_type == "MultiPolygon" else [geom]):
        x, y = g.exterior.xy
        ax.plot(x, y, **kw)


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    cands = json.loads((ROOT / "out" / "candidates.json").read_text())
    h8 = json.loads((RAW / "wbd_huc8_02080204.geojson").read_text())
    h12 = json.loads((RAW / "wbd_huc12_02080204.geojson").read_text())
    to_utm = Transformer.from_crs("EPSG:4326", "EPSG:32617", always_xy=True).transform
    hucs = {f["properties"]["huc12"]: transform(to_utm, shape(f["geometry"])) for f in h12["features"]}
    names = {f["properties"]["huc12"]: f["properties"]["name"] for f in h12["features"]}
    basin = transform(to_utm, shape(h8["features"][0]["geometry"]))

    for c in cands:
        meta = json.loads((ROOT / "scenes" / c["name"] / "scene.json").read_text())
        n, cell = meta["size"], meta["cellSize_m"]
        z = np.fromfile(ROOT / "scenes" / c["name"] / "heights.f32", dtype="<f4").reshape(n, n)
        w, nn = meta["northWest_m"]
        ext = [w, w + n * cell, nn - n * cell, nn]
        fig, ax = plt.subplots(figsize=(9, 9), dpi=120)
        ax.imshow(z, extent=ext, cmap="terrain", vmin=z.min() - 100, vmax=z.max() + 50)
        ax.imshow(hillshade(z, cell), extent=ext, cmap="gray", alpha=0.45)
        for code in c["huc12"]:
            outline(ax, hucs[code], color="crimson", lw=1.6)
        for code, g in hucs.items():
            if code not in c["huc12"]:
                outline(ax, g, color="white", lw=0.6, alpha=0.6)
        ax.set_xlim(ext[0], ext[1]); ax.set_ylim(ext[2], ext[3])
        water = ", ".join(f"{x['name']} {x['km2'] * 100:.0f} ha" for x in c["waterbodies"][:3]) or "none over 5 ha"
        ax.set_title(f"{c['title']}\n{c['area_km2']} km2, {c['shareInSquare'] * 100:.0f} % inside the {c['square_km']:.2f} km square ({c['grid']} grid), "
                     f"relief {c['relief_m']:.0f} m\nlakes/reservoirs: {water}", fontsize=9)
        ax.set_xlabel("UTM 17N easting (m)"); ax.set_ylabel("northing (m)")
        ax.ticklabel_format(style="plain"); ax.tick_params(labelsize=7)
        fig.tight_layout(); fig.savefig(OUT / f"{c['name']}-map.png"); plt.close(fig)

    # Overview: the basin, its HUC12s and every candidate square.
    with rasterio.open(RAW / "rivanna_dem_utm17n_10m.tif") as src:
        step = 8   # 80 m display cells; chosen
        z = src.read(1)[::step, ::step]
        b = src.bounds
    fig, ax = plt.subplots(figsize=(11, 11), dpi=120)
    ext = [b.left, b.left + z.shape[1] * 10 * step, b.top - z.shape[0] * 10 * step, b.top]
    zz = np.where(np.isfinite(z), z, np.nanmin(z))
    ax.imshow(zz, extent=ext, cmap="terrain", vmin=np.nanmin(z) - 100, vmax=np.nanmax(z) + 50)
    ax.imshow(hillshade(zz, 10 * step), extent=ext, cmap="gray", alpha=0.4)
    for code, g in hucs.items():
        outline(ax, g, color="white", lw=0.6)
        p = g.representative_point()
        ax.text(p.x, p.y, names[code].replace("-", "-\n", 1), fontsize=5.5, ha="center", color="black")
    outline(ax, basin, color="black", lw=1.8)
    colours = plt.cm.tab10(np.arange(len(cands)))
    for c, col in zip(cands, colours):
        w, nn = c["northWest_m"]; s = c["square_km"] * 1000
        ax.plot([w, w + s, w + s, w, w], [nn, nn, nn - s, nn - s, nn], color=col, lw=1.6, label=f"{c['title']} ({c['grid']})")
    minx, miny, maxx, maxy = basin.buffer(12000).bounds
    ax.set_xlim(minx, maxx); ax.set_ylim(miny, maxy)
    ax.legend(loc="lower right", fontsize=7)
    ax.set_title("Rivanna River basin (HUC8 02080204) with its HUC12s and the candidate squares", fontsize=10)
    ax.ticklabel_format(style="plain"); ax.tick_params(labelsize=7)
    fig.tight_layout(); fig.savefig(OUT / "overview-map.png"); plt.close(fig)
    print("maps written to", OUT)


if __name__ == "__main__":
    main()
