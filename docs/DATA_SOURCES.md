# Where the world comes from

Open sources, the same families of data that Pocket Pilots lists on its "About" screen. Each one requires attribution in the game.

| Data | Source | Licence | Status |
| --- | --- | --- | --- |
| Globe satellite imagery | NASA Earth Observatory, Blue Marble (Dec. 2004; `web/earth.jpg` and detail tiles `web/earth/` from the 21600×10800 version) | Public domain | In use |
| Globe coastlines and borders | Natural Earth 1:50m (`web/world.js`) | Public domain | In use |
| Airports | OurAirports | Public domain | In use |
| Cities (team base) | Natural Earth, populated places 1:10m (`web/cities.js`) | Public domain | In use |
| Road km | OSRM (demo server) on © OpenStreetMap contributors | ODbL | In use (`uv run pe-data cities`) |
| Sebring layout | Drawn from the circuit map | Own | In use |
| Elevation | AWS Terrain Tiles (Mapzen; USGS and NASA SRTM/3DEP) | Open, with attribution | In use (`web/terrain.js` and, over the whole planet, Terrarium tiles requested from the browser) |
| Forest, dry grass and sand (classification only, the photo is never shown) | USGS The National Map, USDA NAIP orthoimagery (USGSImageryOnly service) | Public domain | In use (`web/ground/` tiles, `web/terrain.js` trees) |
| Layout, pit lane, airport runways, roads, water and buildings | © OpenStreetMap contributors | ODbL | In use (`web/terrain.js`) |
| Planet land cover | ESA WorldCover 2021 v200 (© ESA WorldCover project 2021 / Contains modified Copernicus Sentinel data (2021) processed by ESA WorldCover consortium) | CC BY 4.0 | In use: `uv run pe-data fetch --landcover` + `uv run --extra landcover pe-data landcover` → `web/landcover/` |
| Live weather | NOAA Aviation Weather Center (KSEF METAR) | Public domain | Needs our own server |

`web/terrain.js` is built with `uv run pe-data fetch` (downloads only what is missing, retries and uses an Overpass mirror) or, with the data already in `data/raw/`, with `uv run pe-data terrain`. The script fits the game's `TRACK` onto the OSM circuit (relation 7003292) with a similarity transform (scale ≈ 1.61 m per scene unit, mean error ≈ 14 m). It then converts to scene coordinates the elevation, the real layout, the pit lane and the OSM buildings, warps the USGS aerial photo onto the scene square only to classify the ground (forest, dry grass, sand) and paints the ground and the OSM layers with its own palette (grass and forest tinted with the per-channel gain that matches their mean colour to the Blue Marble around Sebring, so it blends with the globe; stored in `TERRAIN.tint`, which also tints the 3D trees); trees go where the photo is dark green. Elevation is flattened next to the track and exaggerated ×2 in the game (`RELIEF`).

Minimum attribution for elevation: "3DEP, GMTED2010 and SRTM, courtesy of the U.S. Geological Survey" and "Terrain Tiles accessed from registry.opendata.aws/terrain-tiles".
