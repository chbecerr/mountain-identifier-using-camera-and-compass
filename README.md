# Ridgeline

Point your phone at the mountains and see their names over the live camera picture. A static site: no build step, no server, no API keys.

## Put it online

In the GitHub repository: **Settings → Pages → Deploy from a branch → `main`, `/ (root)`**. Open the address it gives you on your phone. HTTPS is required for the camera and sensors, and GitHub Pages provides it.

## How it works

1. GPS gives your position; the compass and gyroscope give the camera's direction, corrected from magnetic to true north (WMM2025).
2. `data/` holds about 66,000 notable peaks worldwide.
3. Elevation tiles are traced from you to each peak. Peaks behind nearer terrain are not labeled. Earth curvature and refraction are included.

It works by position, not by recognizing the picture, so it still labels a peak behind cloud, trees or a building. Phone compasses are often 5 to 15° off: tap **Align** and drag the yellow ridge onto the real one.

Places you have already opened keep working without signal.

**What counts as notable:** the peak has a Wikipedia article linked in OpenStreetMap, names in 3+ languages, 300 m+ of prominence, or an older Wikidata entry (number under 20 million, which skips bulk imports).

## Development

    npm test
    python3 -m http.server     # then open http://localhost:8000

Rebuild the peak data with `tools/extract_peaks.py` (needs `pyarrow` and an S3 listing of an Overture `theme=base/type=land` release), then `tools/build_tiles.py`. When you change files in `data/`, raise the cache version at the top of `sw.js`.

## Credits

- Peaks: © OpenStreetMap contributors, [ODbL](https://opendatacommons.org/licenses/odbl/), via Overture Maps (2026-12-16 release)
- Terrain: [Mapzen Terrain Tiles on AWS](https://registry.opendata.aws/terrain-tiles/), [sources](https://github.com/tilezen/joerd/blob/master/docs/attribution.md)
- Magnetic model: [geomagnetism](https://github.com/naturalatlas/geomagnetism), Apache-2.0 (`js/declination.LICENSE`)
