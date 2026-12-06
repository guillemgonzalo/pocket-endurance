# Where the world comes from

Open sources, the same families of data that Pocket Pilots lists on its "About" screen. Each one requires attribution in the game.

| Data | Source | Licence | Status |
| --- | --- | --- | --- |
| Globe satellite imagery | NASA Earth Observatory, Blue Marble (Dec. 2004; `web/public/earth.jpg` and detail tiles `web/public/earth/` from the 21600×10800 version) | Public domain | In use |
| Globe coastlines and borders | Natural Earth 1:50m (`web/public/world.js`) | Public domain | In use |
| Airports and runways | OurAirports (`airports.csv`, `runways.csv`) | Public domain | In use (`web/public/airports.js`: large airports keep their runways for the base city map) |
| Cities (team base) | Natural Earth, populated places 1:10m (`web/public/cities.js`) | Public domain | In use |
| Road km | OSRM (demo server) on © OpenStreetMap contributors | ODbL | In use (`npm run data -- cities`) |
| Sebring layout | Drawn from the circuit map | Own | In use |
| Base city map | Overture Maps Foundation, release 2026-11-18 (PMTiles at tiles.overturemaps.org: `buildings`, `base`, `transportation`); includes OpenStreetMap, ESA WorldCover, Microsoft and Google Open Buildings | ODbL / CDLA Permissive 2.0, with attribution | In use (`site.ts`, read from the browser: buildings with height, land and sea, land cover and use, water, airport layout, roads) |
| Elevation | AWS Terrain Tiles (Mapzen; USGS and NASA SRTM/3DEP) | Open, with attribution | In use (`web/public/terrain.js`; the base city map, `site.ts`, reads Terrarium tiles from the browser) |
| Forest, dry grass and sand (classification only, the photo is never shown) | USGS The National Map, USDA NAIP orthoimagery (USGSImageryOnly service) | Public domain | In use (`web/public/ground/` tiles, `web/public/terrain.js` trees) |
| Layout, pit lane, airport runways, roads, water and buildings | © OpenStreetMap contributors | ODbL | In use (`web/public/terrain.js`) |
| Live weather | NOAA Aviation Weather Center (KSEF METAR) | Public domain | Needs our own server |

Car models (`web/public/models/`) are credited only on the in-game Credits screen (`CREDITS` in `web/src/ui.ts`), as their licences require.

`web/public/terrain.js` is built with `npm run data -- fetch` (downloads only what is missing, retries and uses an Overpass mirror) or, with the data already in `data/raw/`, with `npm run data -- terrain`. The script fits the game's `TRACK` onto the OSM circuit (relation 7003292) with a similarity transform (scale ≈ 1.61 m per scene unit, mean error ≈ 14 m). It then converts to scene coordinates the elevation, the real layout, the pit lane and the OSM buildings, warps the USGS aerial photo onto the scene square only to classify the ground (forest, dry grass, sand) and paints the ground and the OSM layers with its own palette (grass and forest tinted with the per-channel gain that matches their mean colour to the Blue Marble around Sebring, so it blends with the globe; stored in `TERRAIN.tint`, which also tints the 3D trees); trees go where the photo is dark green. Elevation is flattened next to the track and exaggerated ×2 in the game (`RELIEF`).

Minimum attribution for elevation: "3DEP, GMTED2010 and SRTM, courtesy of the U.S. Geological Survey" and "Terrain Tiles accessed from registry.opendata.aws/terrain-tiles".
