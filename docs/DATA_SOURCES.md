# De dónde sale el mundo

Fuentes abiertas, las mismas familias de datos que lista Pocket Pilots en su pantalla "About". Cada una pide su atribución en el juego.

| Dato | Fuente | Licencia | Estado |
| --- | --- | --- | --- |
| Imagen de satélite del globo | NASA Earth Observatory, Blue Marble (dic. 2004; `web/earth.jpg` y teselas de detalle `web/earth/` de la versión 21600×10800) | Dominio público | En uso |
| Costas y fronteras del globo | Natural Earth 1:50m (`web/world.js`) | Dominio público | En uso |
| Aeropuertos | OurAirports | Dominio público | En uso |
| Ciudades (base del equipo) | Natural Earth, populated places 1:10m (`web/cities.js`) | Dominio público | En uso |
| Km por carretera | OSRM (servidor de demostración) sobre © colaboradores de OpenStreetMap | ODbL | En uso (`uv run pe-data cities`) |
| Trazado de Sebring | Dibujado a partir del plano del circuito | Propio | En uso |
| Relieve | AWS Terrain Tiles (Mapzen; SRTM/3DEP de USGS y NASA) | Abierto, con atribución | En uso (`web/terrain.js` y, en todo el planeta, teselas Terrarium pedidas desde el navegador) |
| Bosque, hierba seca y arena (clasificación, no se enseña la foto) | USGS The National Map, ortoimágenes USDA NAIP (servicio USGSImageryOnly) | Dominio público | En uso (teselas de `web/ground/`, árboles de `web/terrain.js`) |
| Trazado, pit lane, pistas del aeropuerto, carreteras, agua y edificios | © colaboradores de OpenStreetMap | ODbL | En uso (`web/terrain.js`) |
| Cobertura del suelo del planeta | ESA WorldCover 2021 v200 (© ESA WorldCover project 2021 / Contains modified Copernicus Sentinel data (2021) processed by ESA WorldCover consortium) | CC BY 4.0 | En uso: `uv run pe-data fetch --landcover` + `uv run --extra landcover pe-data landcover` → `web/landcover/` |
| Meteo en directo | NOAA Aviation Weather Center (METAR de KSEF) | Dominio público | Necesita servidor propio |

`web/terrain.js` se genera con `uv run pe-data fetch` (baja solo lo que falta, reintenta y usa un espejo de Overpass) o, con los datos ya en `data/raw/`, con `uv run pe-data terrain`. El script encaja el `TRACK` del juego sobre el circuito de OSM (relación 7003292) con una transformación de semejanza (escala ≈ 1,61 m por unidad de escena, error medio ≈ 14 m). Después pasa a coordenadas de la escena el relieve, el trazado real, el pit lane y los edificios de OSM, deforma la foto aérea del USGS al cuadrado de la escena solo para clasificar el suelo (bosque, hierba seca, arena) y pinta con paleta propia el suelo y las capas de OSM (hierba y bosque teñidos con la ganancia por canal que iguala su color medio al de la Blue Marble alrededor de Sebring, para que encaje con el globo; queda en `TERRAIN.tint` y tiñe también los árboles 3D); los árboles van donde la foto es verde oscuro. El relieve se aplana junto a la pista y se exagera ×2 en el juego (`RELIEF`).

Atribución mínima para el relieve: "3DEP, GMTED2010 y SRTM, cortesía del U.S. Geological Survey" y "Terrain Tiles accedido desde registry.opendata.aws/terrain-tiles".
