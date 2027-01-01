# Ridgeline

Point your phone at the mountains and see their names over the live camera picture. A static site: no build step, no server, no API keys.

## Put it online

In the GitHub repository: **Settings → Pages → Deploy from a branch → `main`, `/ (root)`**. Open the address it gives you on your phone. HTTPS is required for the camera and sensors, and GitHub Pages provides it.

## How it works

1. GPS gives your position; the compass and gyroscope give the camera's direction, corrected from magnetic to true north (WMM2025).
2. `data/` holds about 66,000 notable peaks worldwide.
3. Elevation tiles are traced from you to each peak. Peaks behind nearer terrain are not labeled. Earth curvature and refraction are included.

It works by position, not by recognizing the picture, so it still labels a peak behind cloud, trees or a building. Phone compasses are often 5 to 15° off: tap **Align** and drag the orange ridge onto the real one.

Places you have already opened keep working without signal.

## Labeling a photo

**Use a photo** reads the location, direction and lens from the picture's metadata (JPEG, HEIC, PNG, WebP). Whatever is missing, it asks for: pick the spot on a map, by name or by coordinates, and a rough direction. It then finds the ridge line in the picture and fits it to the terrain. If it can't do that with confidence (haze, clouds and trees make it hard), it starts from the direction you gave: drag the orange line onto the mountains, and stretch it with the Camera width slider. Photos are processed in the browser and never uploaded.

- Phones often remove the location when a web page asks for a photo. On iPhone, tap **Options** in the photo picker and turn on **Location**.
- The closer the spot, the better the fit. A few hundred meters matters when the mountains are near.

**What counts as notable:** the peak has a Wikipedia article linked in OpenStreetMap, names in 3+ languages, 300 m+ of prominence, or an older Wikidata entry (number under 20 million, which skips bulk imports).

## Development

    npm test
    python3 -m http.server     # then open http://localhost:8000

Rebuild the peak data with `tools/extract_peaks.py` (needs `pyarrow` and an S3 listing of an Overture `theme=base/type=land` release), then `tools/build_tiles.py`. The start page's pictures are ray-traced from the terrain data by `tools/panorama.mjs`. When you change files in `data/`, raise the cache version at the top of `sw.js`.

## Credits

- Peaks: © OpenStreetMap contributors, [ODbL](https://opendatacommons.org/licenses/odbl/), via Overture Maps (2026-12-16 release)
- Terrain: [Mapzen Terrain Tiles on AWS](https://registry.opendata.aws/terrain-tiles/), [sources](https://github.com/tilezen/joerd/blob/master/docs/attribution.md)
- Map: [Leaflet](https://leafletjs.com) (`vendor/leaflet.LICENSE`), tiles and place search by [OpenStreetMap](https://www.openstreetmap.org/copyright)
- Type: [Source Serif 4](https://github.com/adobe-fonts/source-serif), OFL (`fonts/LICENSE`)
- Magnetic model: [geomagnetism](https://github.com/naturalatlas/geomagnetism), Apache-2.0 (`js/declination.LICENSE`)
