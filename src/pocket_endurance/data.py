"""Descarga y prepara los datos reales del mundo.

    uv run pe-data fetch               relieve + OSM + OurAirports + Blue Marble (solo lo que falta) y genera web/
    uv run pe-data fetch --force       vuelve a bajarlo todo
    uv run pe-data terrain             regenera web/terrain.js desde data/raw/
    uv run pe-data fetch --landcover   además ESA WorldCover 2021 (archivo grande)
    uv run pe-data airports            regenera web/airports.js desde data/raw/airports.csv
"""
import argparse
import csv
import itertools
import json
import math
import re
import shutil
import sys
import time
import urllib.request
import xml.etree.ElementTree as ET

from . import RAW, WEB

UA = {"User-Agent": "pocket-endurance/0.1 (prototipo)"}

SEBRING_BBOX = (-81.38, 27.43, -81.31, 27.49)  # oeste, sur, este, norte


def _tile(lon, lat, z):
    n = 2 ** z
    return int((lon + 180) / 360 * n), int((1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * n)


# Teselas de relieve (zoom 14) que cubren todo el bbox: la escena entera, no solo el circuito
_x0, _y0 = _tile(SEBRING_BBOX[0], SEBRING_BBOX[3], 14)
_x1, _y1 = _tile(SEBRING_BBOX[2], SEBRING_BBOX[1], 14)
TERRAIN_TILES = [(14, x, y) for x in range(_x0, _x1 + 1) for y in range(_y0, _y1 + 1)]
TERRAIN_URL = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png"
OSM_URLS = [  # Overpass se satura a menudo: servidor principal y espejo
    "https://overpass-api.de/api/map?bbox={0},{1},{2},{3}",
    "https://overpass.kumi.systems/api/map?bbox={0},{1},{2},{3}",
]
AIRPORTS_URL = "https://raw.githubusercontent.com/davidmegginson/ourairports-data/main/airports.csv"
WORLDCOVER_URL = ("https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map/"
                  "ESA_WorldCover_10m_2021_v200_N27W084_Map.tif")
KEY_AIRPORTS = ("KMCO", "KSEF")  # llegada aérea (Orlando) y circuito
CITIES_URL = ("https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/"
              "ne_10m_populated_places.geojson")  # trae NAME_ES
OSRM = "https://router.project-osrm.org/table/v1/driving/"  # servidor de demostración: máx. 1 petición/s
_BM_HI = "world.topo.bathy.200412.3x21600x10800.jpg"  # ≈ 1,9 km/píxel: teselas de detalle al acercar
NE = "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/"
BORDER_FILES = ("ne_50m_coastline.geojson", "ne_50m_admin_0_boundary_lines_land.geojson")
DETAIL = (16, 8, 1350)  # teselas de detalle: columnas × filas de 22,5°, píxeles por lado
_BM = "world.topo.bathy.200412.3x5400x2700.jpg"  # NASA Blue Marble Next Generation, diciembre, con relieve y batimetría
EARTH_URLS = [
    "https://assets.science.nasa.gov/content/dam/science/esd/eo/images/bmng/bmng-topography-bathymetry/december/" + _BM,
    "https://eoimages.gsfc.nasa.gov/images/imagerecords/73000/73909/" + _BM,
]


def download(urls, dest, force=False, check=None):
    """Descarga probando cada URL hasta 3 veces. Escribe en .part y renombra: nunca deja ficheros a medias.
    Devuelve True si el fichero queda en disco."""
    rel = dest.relative_to(RAW.parent.parent)
    if dest.exists() and not force:
        print(f"  {rel}  (ya estaba)")
        return True
    dest.parent.mkdir(parents=True, exist_ok=True)
    part = dest.with_name(dest.name + ".part")
    for url in [urls] if isinstance(urls, str) else urls:
        for attempt in range(3):
            try:
                req = urllib.request.Request(url, headers=UA)
                with urllib.request.urlopen(req, timeout=300) as r, open(part, "wb") as f:
                    shutil.copyfileobj(r, f)
                if check and not check(part):
                    raise ValueError("respuesta incompleta o con error")
                part.replace(dest)
                print(f"  {rel}  ({dest.stat().st_size / 1024:.0f} KB)")
                return True
            except (OSError, ValueError) as e:  # red, HTTP 429/504 de Overpass, respuesta truncada...
                print(f"  {rel}: {url.split('/')[2]} falló ({e}), intento {attempt + 1}/3")
                time.sleep(5 * (attempt + 1))
    part.unlink(missing_ok=True)
    print(f"  {rel}: NO DESCARGADO")
    return False


def _osm_ok(p):
    with open(p, "rb") as f:
        f.seek(max(0, p.stat().st_size - 64))
        return b"</osm>" in f.read()


def fetch(landcover=False, force=False):
    ok = True
    print(f"Relieve: AWS Terrain Tiles ({len(TERRAIN_TILES)} teselas)")
    for z, x, y in TERRAIN_TILES:
        ok &= download(TERRAIN_URL.format(z=z, x=x, y=y), RAW / "terrain" / f"{z}_{x}_{y}.png", force)
    print("Carreteras, pistas, edificios y agua: OpenStreetMap")
    osm = download([u.format(*SEBRING_BBOX) for u in OSM_URLS], RAW / "osm" / "sebring.osm", force, _osm_ok)
    print("Aeropuertos: OurAirports")
    ok &= download(AIRPORTS_URL, RAW / "airports.csv", force) and osm
    if landcover:
        print("Cobertura del suelo: ESA WorldCover 2021 (puede tardar)")
        ok &= download(WORLDCOVER_URL, RAW / "landcover" / WORLDCOVER_URL.rsplit("/", 1)[1], force)
    print("Imagen de la Tierra: NASA Blue Marble")
    ok &= download(EARTH_URLS, RAW / "earth" / "bluemarble.jpg", force)
    ok &= download([u.replace(_BM, _BM_HI) for u in EARTH_URLS], RAW / "earth" / "bluemarble_21600.jpg", force)
    print("Costas y fronteras: Natural Earth 1:50m")
    for name in BORDER_FILES:
        ok &= download(NE + name, RAW / name, force)
    print("Ciudades: Natural Earth")
    ok &= download(CITIES_URL, RAW / "places.geojson", force)
    if not ok:
        raise SystemExit("Faltan descargas. Vuelve a lanzar `uv run pe-data fetch`: solo baja lo que falta.")
    print("Generando web/:")
    build_terrain()
    build_airports()
    build_earth()
    build_cities()
    print("Listo.")


def build_airports():
    """web/airports.js: ap = [lat, lon, código OACI, nivel]. El nivel decide desde qué zoom se ve en el mapa:
    0 = grande, 1 = mediano con vuelos regulares, 2 = otros medianos y pequeños con vuelos regulares."""
    ap, key = [], {}
    with open(RAW / "airports.csv", encoding="utf-8") as f:
        for r in csv.DictReader(f):
            try:
                lat, lon = float(r["latitude_deg"]), float(r["longitude_deg"])
            except ValueError:
                continue
            sched, typ = r["scheduled_service"] == "yes", r["type"]
            tier = (0 if typ == "large_airport" else 1 if typ == "medium_airport" and sched
                    else 2 if typ == "medium_airport" or (typ == "small_airport" and sched) else None)
            if tier is not None or r["ident"] in KEY_AIRPORTS:
                ap.append([round(lat, 3), round(lon, 3), r["icao_code"] or r["gps_code"] or r["ident"],
                           0 if tier is None else tier])
            if r["ident"] in KEY_AIRPORTS:
                key[r["ident"]] = {"lat": lat, "lon": lon, "name": r["name"], "iata": r["iata_code"]}
    ap.sort(key=lambda a: a[3])  # los importantes primero: ganan el sitio de las etiquetas
    out = WEB / "airports.js"
    out.write_text("window.AIRPORTS=" + json.dumps({"ap": ap, "key": key}, separators=(",", ":")) + ";")
    print(f"{len(ap)} aeropuertos ({sum(a[3] == 0 for a in ap)} grandes) -> {out}")


def globe_gain(img, r=.25):
    """Ganancia por canal que lleva el color medio de img al de la tesela de la Blue Marble alrededor de Sebring (±r°)."""
    from PIL import Image, ImageStat

    px = DETAIL[2]
    ra, co = int((90 - LAT0) // 22.5), int((LON0 + 180) // 22.5)
    k = px / 22.5
    x, y = (LON0 + 180 - co * 22.5) * k, (90 - LAT0 - ra * 22.5) * k
    bm = Image.open(WEB / "earth" / f"{ra}_{co}.jpg").convert("RGB").crop((x - r * k, y - r * k, x + r * k, y + r * k))
    return [b / max(a, 1) for a, b in zip(ImageStat.Stat(img).mean, ImageStat.Stat(bm).mean, strict=True)]


def build_earth():
    """web/earth.jpg: Blue Marble reducida a 4096×2048 (el juego la pinta con píxeles nítidos)."""
    from PIL import Image

    out = WEB / "earth.jpg"
    Image.open(RAW / "earth" / "bluemarble.jpg").convert("RGB").resize((4096, 2048), Image.Resampling.LANCZOS).save(
        out, quality=86)
    print(f"Tierra -> {out} ({out.stat().st_size / 1024:.0f} KB)")
    # teselas de detalle web/earth/<fila>_<columna>.jpg, el juego carga solo las que ve al acercar
    Image.MAX_IMAGE_PIXELS = None
    hi = Image.open(RAW / "earth" / "bluemarble_21600.jpg").convert("RGB")
    cols, rows, px = DETAIL
    tw, th = hi.width // cols, hi.height // rows
    (WEB / "earth").mkdir(exist_ok=True)
    for r in range(rows):
        for c in range(cols):
            hi.crop((c * tw, r * th, (c + 1) * tw, (r + 1) * th)).resize((px, px), Image.Resampling.LANCZOS).save(
                WEB / "earth" / f"{r}_{c}.jpg", quality=82)
    size = sum(f.stat().st_size for f in (WEB / "earth").glob("*.jpg"))
    print(f"Teselas de detalle -> web/earth/ ({cols * rows}, {size / 2**20:.0f} MB)")
    # costas y fronteras como líneas (el juego las dibuja nítidas a cualquier zoom)
    lines = []
    for name in BORDER_FILES:
        for f in json.loads((RAW / name).read_text(encoding="utf-8"))["features"]:
            g = f["geometry"]
            for ln in [g["coordinates"]] if g["type"] == "LineString" else g["coordinates"]:
                lines.append([[round(x, 2), round(y, 2)] for x, y in ln])
    out = WEB / "world.js"
    out.write_text("window.WORLD=" + json.dumps({"borders": lines}, separators=(",", ":")) + ";")
    print(f"Costas y fronteras -> {out} ({out.stat().st_size / 1024:.0f} KB)")


# ---------- ciudades para la base del equipo ----------
def _gc_km(a, b):
    la1, lo1, la2, lo2 = map(math.radians, (a[0], a[1], b[0], b[1]))
    x = math.sin((la2 - la1) / 2) ** 2 + math.cos(la1) * math.cos(la2) * math.sin((lo2 - lo1) / 2) ** 2
    return 12742 * math.asin(math.sqrt(x))


def _osrm_km(srcs, dsts):
    """Matriz de km por carretera (OSRM) de srcs a dsts, puntos (lat, lon). None = no hay ruta (océano)."""
    pts = ";".join(f"{lo:.5f},{la:.5f}" for la, lo in srcs + dsts)
    n = len(srcs)
    url = (f"{OSRM}{pts}?sources={';'.join(map(str, range(n)))}"
           f"&destinations={';'.join(map(str, range(n, n + len(dsts))))}&annotations=distance")
    for attempt in range(5):
        time.sleep(1.1)  # política de uso del servidor de demostración
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=60) as r:
                d = json.load(r)
            if d.get("code") == "Ok":
                m = [[None if x is None else round(x / 1000) for x in row] for row in d["distances"]]
                # El servidor de demostración a veces coloca puntos en otro sitio cuando el lote mezcla
                # regiones (da 0 km). Ajuste a más de 5 km = sospechoso: esas filas se repiten de una en una.
                bad_s = {i for i, w in enumerate(d["sources"]) if w["distance"] > 5000}
                bad_d = {j for j, w in enumerate(d["destinations"]) if w["distance"] > 5000}
                if (bad_s or bad_d) and n + len(dsts) > 2:  # repetir esas filas par a par
                    return [[_osrm_km([s], [t])[0][0] for t in dsts] if bad_d or i in bad_s else row
                            for i, (s, row) in enumerate(zip(srcs, m, strict=True))]
                return [[None if i in bad_s or j in bad_d else x for j, x in enumerate(row)]
                        for i, row in enumerate(m)]
            raise ValueError(d.get("code"))
        except (OSError, ValueError) as e:
            print(f"  OSRM falló ({e}), intento {attempt + 1}/5")
            time.sleep(5 * (attempt + 1))
    raise SystemExit("OSRM no responde. Vuelve a lanzar `uv run pe-data cities`: sigue donde lo dejó.")


def build_cities():
    """web/cities.js: c = [nombre, país, lat, lon, km por carretera a Sebring (0 = sin carretera),
    aeropuerto de salida (OACI), km por carretera hasta él]; mco = km Orlando → Sebring.
    Las rutas salen de OSRM (OpenStreetMap) y se guardan en data/raw/routes.json para no repetirlas."""
    feats = json.loads((RAW / "places.geojson").read_text(encoding="utf-8"))["features"]
    # nombre en español, país como ISO (el juego lo traduce con Intl.DisplayNames), nombre inglés para buscar
    cities = sorted({((p["NAME_ES"] or p["NAME"]).strip(), p["ISO_A2"] if p["ISO_A2"].isalpha() else p["ADM0NAME"],
                      round(p["LATITUDE"], 3), round(p["LONGITUDE"], 3), p["POP_MAX"], p["NAME"])
                     for p in (f["properties"] for f in feats)}, key=lambda c: -c[4])
    big = []
    with open(RAW / "airports.csv", encoding="utf-8") as f:
        for r in csv.DictReader(f):
            if r["type"] == "large_airport" and r["icao_code"]:
                big.append((float(r["latitude_deg"]), float(r["longitude_deg"]), r["icao_code"]))
    cache_p = RAW / "routes.json"
    cache = json.loads(cache_p.read_text()) if cache_p.exists() else {}
    save = lambda: cache_p.write_text(json.dumps(cache))
    seb, mco = (27.455, -81.348), (28.429, -81.309)
    if "mco" not in cache:
        cache["mco"] = _osrm_km([mco], [seb])[0][0]
    # 1) carretera hasta Sebring: solo América (el resto no tiene ruta por tierra)
    todo = sorted((c for c in cities if c[3] < -30 and f"seb {c[2]},{c[3]}" not in cache), key=lambda c: c[3])
    for i in range(0, len(todo), 90):
        part = todo[i:i + 90]
        print(f"  carretera a Sebring {i + len(part)}/{len(todo)}")
        for c, row in zip(part, _osrm_km([c[2:4] for c in part], [seb]), strict=True):
            cache[f"seb {c[2]},{c[3]}"] = row[0]
        save()
    # 2) aeropuerto grande más cercano: línea recta ×1,3 (rodeo típico de carretera; tramo corto, OSRM no compensa)
    ap = {}
    for c in cities:
        a = min(big, key=lambda a, c=c: _gc_km(c[2:4], a))
        ap[c] = (round(_gc_km(c[2:4], a) * 1.3), a[2])
    out = WEB / "cities.js"
    rows = [[c[0], c[1], c[2], c[3], cache.get(f"seb {c[2]},{c[3]}") or 0,
             ap[c][1], ap[c][0]] + ([c[5]] if c[5] != c[0] else []) for c in cities]
    out.write_text("window.CITIES=" + json.dumps({"c": rows, "mco": cache["mco"]}, ensure_ascii=False,
                                                 separators=(",", ":")) + ";", encoding="utf-8")
    print(f"{len(rows)} ciudades ({sum(bool(r[4]) for r in rows)} con carretera a Sebring) -> {out} "
          f"({out.stat().st_size / 1024:.0f} KB)")


# ---------- terreno real alrededor del circuito ----------
CIRCUIT_REL = "7003292"  # relación OSM type=circuit "Sebring International Raceway"
LAT0, LON0 = 27.455, -81.35
MX, MY = 111320 * math.cos(math.radians(LAT0)), 110574  # metros por grado (equirectangular local)
HALF, GRID = 1000, 161  # la malla cubre la escena [-HALF, HALF]² con GRID×GRID vértices
ORTHO = ("https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/export"
         "?bbox={},{},{},{}&bboxSR=4326&imageSR=4326&size={},{}&format=jpg&f=image")  # USGS/USDA NAIP, dominio público
GRASS = [(84, 140, 50), (98, 150, 56), (118, 156, 64), (142, 160, 82)]  # césped, de verde vivo a seco
FOREST, SAND, WATER = (46, 92, 38), (196, 180, 128), (52, 98, 124)
ASPHALT, RUNWAY, CONCRETE, DIRT = (72, 75, 80), (56, 58, 62), (150, 150, 144), (160, 138, 96)
ROAD_W = {"primary": 11, "secondary": 9, "tertiary": 8, "tertiary_link": 6, "unclassified": 6, "residential": 6,
          "service": 4, "raceway": 12, "track": 3}  # ancho en metros si OSM no lo dice
BUILD_COLS = ["#ddd8cc", "#cfd2d6", "#bdb5a6", "#e6e2da", "#a84a3c"]
EXT, TILE, LEVELS = 3072, 512, 5  # suelo por teselas: [-EXT, EXT]², pirámide de 5 niveles de 512 px (hoja ≈ 0,75 unidades/px)


def track_svg_points(n=400):
    """Puntos equiespaciados del path TRACK de web/index.html (solo M, L, Q, Z absolutos)."""
    m = re.search(r"const TRACK = '([^']+)'", (WEB / "index.html").read_text())
    assert m, "no está const TRACK en web/index.html"
    d = m.group(1)
    tok = re.findall(r"[MLQZ]|-?[\d.]+", d)
    pts, i, cur = [], 0, 0j
    while i < len(tok):
        c = tok[i]
        if c in "ML":
            cur = complex(float(tok[i + 1]), float(tok[i + 2]))
            pts.append(cur)
            i += 3
        elif c == "Q":
            ctl, end = complex(float(tok[i + 1]), float(tok[i + 2])), complex(float(tok[i + 3]), float(tok[i + 4]))
            pts += [(1 - t) ** 2 * cur + 2 * (1 - t) * t * ctl + t * t * end for t in (k / 16 for k in range(1, 17))]
            cur = end
            i += 5
        elif c == "Z":
            i += 1
        else:
            raise ValueError(f"comando SVG no soportado: {c}")
    return [p - complex(425, 345) for p in resample(pts, n)]  # mismas coordenadas que PTS en el juego


def resample(pts, n):
    """n puntos equiespaciados a lo largo de un anillo cerrado."""
    ring = pts + [pts[0]]
    seg = [abs(b - a) for a, b in itertools.pairwise(ring)]
    total, out, k, acc = sum(seg), [], 0, 0.0
    for j in range(n):
        s = j * total / n
        while acc + seg[k] < s:
            acc += seg[k]
            k += 1
        t = (s - acc) / seg[k] if seg[k] else 0
        out.append(ring[k] + (ring[k + 1] - ring[k]) * t)
    return out


def fit_similarity(a, b):
    """Busca c, t, espejo tales que b ≈ c·a + t (complejos: giro + escala), probando inicio y sentido."""
    n, best = len(a), (math.inf, 0j, 0j, False)
    for mirror in (False, True):
        aa = [p.conjugate() for p in a] if mirror else a
        ma = sum(aa) / n
        ac = [p - ma for p in aa]
        na = sum(abs(p) ** 2 for p in ac)
        for bb in (b, b[::-1]):
            for sh in range(n):
                bs = bb[sh:] + bb[:sh]
                mb = sum(bs) / n
                c = sum(p.conjugate() * (q - mb) for p, q in zip(ac, bs)) / na
                err = sum(abs(c * p + mb - q) ** 2 for p, q in zip(ac, bs))
                if err < best[0]:
                    best = (err, c, mb - c * ma, mirror)
    err, c, t, mirror = best
    return c, t, mirror, math.sqrt(err / n)


def build_terrain():
    from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageStat

    root = ET.parse(RAW / "osm" / "sebring.osm").getroot()
    nodes = {nd.get("id"): complex((float(nd.get("lon", 0)) - LON0) * MX, -(float(nd.get("lat", 0)) - LAT0) * MY)
             for nd in root.iter("node")}  # metros: x = este, imag = sur (igual que la escena)
    ways = {w.get("id"): w for w in root.iter("way")}

    def way_pts(w):
        return [nodes[nd.get("ref")] for nd in w.findall("nd") if nd.get("ref") in nodes]

    # 1) circuito real encadenando las vías de la relación
    rel = next(r for r in root.iter("relation") if r.get("id") == CIRCUIT_REL)
    loop = []
    for m in rel.findall("member"):
        p = way_pts(ways[m.get("ref")])
        if loop and abs(p[-1] - loop[-1]) < abs(p[0] - loop[-1]):
            p = p[::-1]
        loop += p[1:] if loop else p
    a = track_svg_points()
    c, t, mirror, rms = fit_similarity(a, resample(loop, len(a)))
    scale = abs(c)
    print(f"Circuito OSM {sum(abs(q - p) for p, q in itertools.pairwise(loop)):.0f} m · "
          f"escala {scale:.3f} m/unidad · giro {math.degrees(math.atan2(c.imag, c.real)):.1f}° · "
          f"espejo {mirror} · error medio {rms:.0f} m")

    def to_scene(m):
        s = (m - t) / c
        return s.conjugate() if mirror else s

    def to_metres(s):
        return c * (s.conjugate() if mirror else s) + t

    # 2) relieve Terrarium: mosaico de las teselas descargadas
    z = TERRAIN_TILES[0][0]
    xs, ys = sorted({x for _, x, _ in TERRAIN_TILES}), sorted({y for _, _, y in TERRAIN_TILES})
    mosaic = Image.new("RGB", (256 * len(xs), 256 * len(ys)))
    for _, x, y in TERRAIN_TILES:
        mosaic.paste(Image.open(RAW / "terrain" / f"{z}_{x}_{y}.png").convert("RGB"),
                     (256 * (x - xs[0]), 256 * (y - ys[0])))
    px, (W, H) = mosaic.load(), mosaic.size

    def elev(m):
        lon, lat = LON0 + m.real / MX, LAT0 - m.imag / MY
        fx = ((lon + 180) / 360 * 2 ** z - xs[0]) * 256
        fy = ((1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * 2 ** z - ys[0]) * 256
        fx, fy = min(max(fx, 0), W - 1.001), min(max(fy, 0), H - 1.001)  # fuera del mosaico: borde
        x0, y0, u, v = int(fx), int(fy), fx % 1, fy % 1

        def h(x, y):
            r, g, b = px[x, y]  # ty: ignore[not-iterable, not-subscriptable]  (PIL tipa el píxel como int|float|tuple)
            return r * 256 + g + b / 256 - 32768

        return ((h(x0, y0) * (1 - u) + h(x0 + 1, y0) * u) * (1 - v)
                + (h(x0, y0 + 1) * (1 - u) + h(x0 + 1, y0 + 1) * u) * v)

    base = sorted(elev(to_metres(p)) for p in a)[len(a) // 2]
    track_dense = a[::2]
    hs = []
    for j in range(GRID):
        for i in range(GRID):
            s = complex(-HALF + 2 * HALF * i / (GRID - 1), -HALF + 2 * HALF * j / (GRID - 1))
            d = min(abs(s - p) for p in track_dense)
            edge = min(HALF - abs(s.real), HALF - abs(s.imag))
            k = min(max((d - 30) / 60, 0), 1) * min(edge / 150, 1)  # plano junto a la pista y en el borde
            hs.append(round((elev(to_metres(s)) - base) * k, 1))

    # 3) trazado real en coordenadas de la escena, con la salida y el sentido del TRACK del juego
    ls = resample([to_scene(p) for p in loop], 3600)
    k0 = min(range(len(ls)), key=lambda k: abs(ls[k] - a[0]))
    ls = ls[k0:] + ls[:k0]
    k1 = min(range(len(ls)), key=lambda k: abs(ls[k] - a[len(a) // 20]))
    if k1 > len(ls) // 2:
        ls = ls[:1] + ls[1:][::-1]
    real = resample(ls, 900)
    pit = next(w for w in ways.values() if any(x.get("v") == "Pit Lane" for x in w.iter("tag")))

    def flat(pts):
        return [round(v, 1) for p in pts for v in (p.real, p.imag)]

    # 4) foto aérea (USGS NAIP) deformada a la escena. No se enseña: solo dice dónde hay bosque, hierba seca o arena
    def ortho(name, half, px_out, m_per_px):
        corners = [to_metres(complex(x, y)) for x in (-half, half) for y in (-half, half)]
        lo0, lo1 = (LON0 + min(c.real for c in corners) / MX, LON0 + max(c.real for c in corners) / MX)
        la0, la1 = (LAT0 - max(c.imag for c in corners) / MY, LAT0 - min(c.imag for c in corners) / MY)
        w, h = round((lo1 - lo0) * MX / m_per_px), round((la1 - la0) * MY / m_per_px)
        n = math.ceil(max(w, h) / 2048)  # el servidor no da más de ~2048 px por petición: n×n teselas
        tw, th = math.ceil(w / n), math.ceil(h / n)
        img = Image.new("RGB", (tw * n, th * n))
        ref = RAW / "ortho" / f"{name}_ref.jpg"  # foto entera a menos resolución: cada tesela se iguala a ella (el servidor
        if n > 1 and not download(ORTHO.format(lo0, la0, lo1, la1, w // n, h // n), ref):  # estira el color en cada petición)
            raise SystemExit("Sin foto aérea: vuelve a lanzarlo")
        for i, j in itertools.product(range(n), range(n)):
            src = RAW / "ortho" / f"{name}_{m_per_px:.2f}_{i}_{j}.jpg"
            box = (lo0 + (lo1 - lo0) * i / n, la1 - (la1 - la0) * (j + 1) / n, lo0 + (lo1 - lo0) * (i + 1) / n, la1 - (la1 - la0) * j / n)
            if not download(ORTHO.format(*box, tw, th), src):
                raise SystemExit("Sin foto aérea: vuelve a lanzarlo")
            t = Image.open(src).convert("RGB").resize((tw, th))
            if n > 1:
                r = Image.open(ref).convert("RGB")
                r = r.crop((r.width * i // n, r.height * j // n, r.width * (i + 1) // n, r.height * (j + 1) // n))
                a, b = ImageStat.Stat(t), ImageStat.Stat(r)
                t = Image.merge("RGB", [band.point(lambda v, k=k, a=a, b=b: (v - a.mean[k]) * b.stddev[k] / a.stddev[k] + b.mean[k])
                                        for k, band in enumerate(t.split())])
            img.paste(t, (i * tw, j * th))
        iw, ih = img.size

        def f(u, v):  # píxel de salida -> píxel de la foto
            m = to_metres(complex(-half + 2 * half * u / px_out, -half + 2 * half * v / px_out))
            lon, lat = LON0 + m.real / MX, LAT0 - m.imag / MY
            return (lon - lo0) / (lo1 - lo0) * iw, (la1 - lat) / (la1 - la0) * ih

        o, x1, y1 = f(0, 0), f(1, 0), f(0, 1)  # es afín: basta con tres puntos
        out = img.transform((px_out, px_out), Image.Transform.AFFINE, (x1[0] - o[0], y1[0] - o[0], o[0], x1[1] - o[1], y1[1] - o[1], o[1]),
                            Image.Resampling.BILINEAR)
        return out

    def is_wood(r, g, b):  # copas de árbol en la foto: verde oscuro
        return g >= r and g > b + 6 and r + g + b < 260

    # 5) suelo pintado con paleta propia (estética Pocket Pilots), nada de foto: clases + OSM
    def natural(ph, px, gain=(1, 1, 1)):  # hierba, arena y bosque pintados con la paleta, clases sacadas de la foto
        def tint(c, g=gain):
            return tuple(min(255, round(v * k)) for v, k in zip(c, g, strict=True))

        m = px // 4  # las clases se sacan a 1/4 y se suavizan al subir: manchas blandas, bordes pixelados
        small = ph.resize((m, m), Image.Resampling.BOX)
        dry, wood, sand = (Image.new("L", (m, m)) for _ in range(3))
        px_d, px_w, px_s = [], [], []
        for r, g, b in small.getdata():
            px_w.append(255 * is_wood(r, g, b))
            px_s.append(255 * (r > g + 6 and r + g + b > 450))
            px_d.append(max(0, min(255, int(((r + g + b) / 3 - 95) * 3.5))))
        for im, d in ((dry, px_d), (wood, px_w), (sand, px_s)):
            im.putdata(d)

        def up(im):
            return im.resize((px, px), Image.Resampling.BILINEAR).filter(ImageFilter.GaussianBlur(px / m * .9))

        lvl = up(dry).point(lambda v: min(3, v // 64))  # 4 tonos de césped, de verde vivo a hierba seca
        pal = [c for rgb in map(tint, GRASS) for c in rgb] + [0] * (768 - 3 * len(GRASS))
        lvl = lvl.convert("P")
        lvl.putpalette(pal)
        img = lvl.convert("RGB")
        img = Image.composite(Image.new("RGB", (px, px), tint(SAND, (sum(gain) / 3,) * 3)), img, up(sand).point(lambda v: 255 * (v > 120)))
        return Image.composite(Image.new("RGB", (px, px), tint(FOREST)), img, up(wood).point(lambda v: 255 * (v > 100)))

    def paint(half, px, ph, gain):
        # colores reales: hierba y bosque se tiñen con la ganancia que los iguala a la Blue Marble de alrededor (el globo);
        # la arena solo se oscurece, para que no se vuelva rosa
        img = natural(ph, px, gain)
        k = px / (2 * half)  # píxeles por unidad de escena
        km = k / scale  # píxeles por metro
        dr = ImageDraw.Draw(img)

        def P(pts):
            return [((q.real + half) * k, (q.imag + half) * k) for q in map(to_scene, pts)]

        lines, polys = [], []
        for w in ways.values():
            tg = {x.get("k", ""): x.get("v", "") for x in w.iter("tag")}
            pts = way_pts(w)
            if len(pts) < 2:
                continue
            closed = pts[0] == pts[-1] and len(pts) > 3
            wm = float(tg["width"]) if tg.get("width", "").replace(".", "").isdigit() else None
            if closed and (tg.get("natural") == "water" or tg.get("landuse") in ("reservoir", "basin")):
                polys.append((0, WATER, pts))
            elif closed and (tg.get("aeroway") == "apron" or "area:highway" in tg):
                polys.append((1, CONCRETE, pts))
            elif closed and tg.get("amenity") == "parking":
                polys.append((1, ASPHALT, pts))
            elif tg.get("aeroway") in ("runway", "taxiway") and not closed:
                rw = tg["aeroway"] == "runway"
                lines.append((3 if rw else 2, RUNWAY if rw else ASPHALT, wm or (45 if rw else 18), pts, rw))
            elif tg.get("highway") == "raceway" and all(min(abs(to_scene(q) - r) for r in real[::4]) < 9 for q in pts):
                continue  # el trazado principal ya lo dibuja el juego en 3D
            elif tg.get("highway") in ROAD_W:
                hw = tg["highway"]
                lines.append((2, DIRT if hw == "track" else ASPHALT, wm or ROAD_W[hw], pts, False))
        for _, col, pts in sorted(polys, key=lambda t: t[0]):
            dr.polygon(P(pts), fill=col)
        for _, col, wd, pts, _ in sorted(lines, key=lambda t: t[0]):
            dr.line(P(pts), fill=col, width=max(1, round(wd * km)), joint="curve")
        fine = Image.effect_noise((px, px), 5)  # grano fino + manchas grandes, como el césped cortado
        big = Image.effect_noise((px // 48,) * 2, 10).resize((px, px), Image.Resampling.BICUBIC)
        n = ImageChops.add(fine, big, 1, -128)
        img = ImageChops.add(img, Image.merge("RGB", (n, n, n)), 1, -128)
        dr = ImageDraw.Draw(img)
        for *_, pts, rw in lines:  # eje discontinuo blanco de las pistas de aterrizaje
            if not rw:
                continue
            q, left, on = P(pts), 0.0, True
            for a, b in itertools.pairwise(q):
                seg = math.dist(a, b)
                t = 0.0
                while t < seg:
                    d = min(seg - t, (30 * km) - left)
                    if on:
                        dr.line([(a[0] + (b[0] - a[0]) * t / seg, a[1] + (b[1] - a[1]) * t / seg),
                                 (a[0] + (b[0] - a[0]) * (t + d) / seg, a[1] + (b[1] - a[1]) * (t + d) / seg)],
                                fill=(232, 232, 228), width=max(1, round(1.2 * km)))
                    t, left = t + d, left + d
                    if left >= 30 * km - 1e-6:
                        left, on = 0.0, not on
        return img

    # un solo suelo pintado a resolución de hoja, cortado en pirámide: web/ground/<nivel>_<columna>_<fila>.jpg
    # (nivel 0 = todo en una tesela; el juego carga solo las que tiene cerca la cámara, más detalle cuanto más cerca)
    full = TILE * 2 ** (LEVELS - 1)
    ph = ortho("sebring_all", EXT, full, scale * 2 * EXT / full)
    gain = globe_gain(natural(ph, 1024))
    print("Tono del suelo igualado a la Blue Marble: ganancia R/G/B " + " / ".join(f"{g:.2f}" for g in gain))
    big = paint(EXT, full, ph, gain)
    shutil.rmtree(WEB / "ground", ignore_errors=True)
    (WEB / "ground").mkdir()
    for lv in range(LEVELS):
        n = 2 ** lv
        im = big if n * TILE == full else big.resize((n * TILE,) * 2, Image.Resampling.BOX)
        if n * TILE == 2048:
            im.save(WEB / "ground" / "top.jpg", quality=85)  # para el parche del globo
        for i, j in itertools.product(range(n), range(n)):
            im.crop((i * TILE, j * TILE, (i + 1) * TILE, (j + 1) * TILE)).save(WEB / "ground" / f"{lv}_{i}_{j}.jpg", quality=85, subsampling=0)

    # 6) edificios OSM extruidos, colores de una paleta corta (hangares gris claro)
    def inside(pts):
        return any(abs(s.real) < EXT and abs(s.imag) < EXT for s in map(to_scene, pts))

    def near_track(pts):
        return any(min(abs(to_scene(p) - q) for q in real[::3]) < 10 for p in pts)

    buildings = []
    for w in ways.values():
        tg = {x.get("k", ""): x.get("v", "") for x in w.iter("tag")}
        pts = way_pts(w)
        if not ("building" in tg or tg.get("aeroway") == "hangar") or len(pts) < 4 or not inside(pts):
            continue
        if pts[0] != pts[-1] or near_track(pts):
            continue
        lv = tg.get("height", "").split()[0] if tg.get("height") else None
        hm = float(lv) if lv and lv.replace(".", "").isdigit() else (
            3.2 * float(tg["building:levels"]) if tg.get("building:levels", "").isdigit()
            else 9 if tg.get("aeroway") == "hangar" else 5)
        col = "#c4c9d0" if tg.get("aeroway") == "hangar" else BUILD_COLS[int(w.get("id", 0)) % len(BUILD_COLS)]
        buildings.append([round(hm / scale, 1), col, flat(map(to_scene, pts))])

    # 7) árboles donde la foto es verde oscuro (copas), en una rejilla de 8 unidades en todo el suelo
    step, trees, m = 8, [], 2 * EXT // 8
    small = ph.resize((m, m), Image.Resampling.BOX).load()
    for j in range(m):
        for i in range(m):
            x, y = -EXT + (i + .5) * step, -EXT + (j + .5) * step
            if is_wood(*small[i, j]) and (max(abs(x), abs(y)) > HALF + 50 or min(abs(complex(x, y) - q) for q in real[::6]) > 16):
                trees += [round(x), round(y)]

    out = WEB / "terrain.js"
    def geo(s):
        m = to_metres(s)
        return LAT0 - m.imag / MY, LON0 + m.real / MX
    g0, gx, gz = geo(0), geo(1), geo(1j)  # escena -> lat/lon (afín): origen y grados por unidad en x y en z
    data = {"scale": round(scale, 4), "half": HALF, "far": EXT, "tile": [LEVELS, TILE], "grid": GRID, "h": hs, "loop": flat(real),
            "tint": [round(g, 3) for g in gain], "geo": [round(v, 9) for v in (*g0, gx[0] - g0[0], gx[1] - g0[1], gz[0] - g0[0], gz[1] - g0[1])],
            "pit": flat(map(to_scene, way_pts(pit))), "buildings": buildings, "trees": trees}
    out.write_text("window.TERRAIN=" + json.dumps(data, separators=(",", ":")) + ";")
    print(f"{len(buildings)} edificios, {len(trees) // 2} árboles, relieve "
          f"{min(hs):+.1f}/{max(hs):+.1f} m -> {out} ({out.stat().st_size / 1024:.0f} KB)")


def build_landcover(z0=10, z1=13):
    """ESA WorldCover -> web/landcover/<z>/<x>/<y>.png: teselas Web Mercator de 256 px con la CLASE en gris
    (10 árbol, 20 matorral, 30 hierba, 40 cultivo, 50 urbano, 60 desnudo, 70 nieve, 80 agua, 90 humedal, 95 manglar,
    100 musgo, 0 sin dato). El juego las colorea con su paleta; fuera de ellas sigue la Blue Marble."""
    import numpy as np
    import rasterio
    from PIL import Image
    from rasterio.enums import Resampling
    from rasterio.windows import from_bounds
    src_files = sorted((RAW / "landcover").glob("*_Map.tif"))
    if not src_files:
        sys.exit("Falta WorldCover: uv run pe-data fetch --landcover")
    out = WEB / "landcover"
    shutil.rmtree(out, ignore_errors=True)
    lat_y = lambda y, z: math.degrees(math.atan(math.sinh(math.pi * (1 - 2 * y / 2 ** z))))
    n_files = size = 0
    bounds = []
    for f in src_files:
        with rasterio.open(f) as ds:
            w, s, e, n = ds.bounds
            bounds.append([round(v, 4) for v in (w, s, e, n)])
            for z in range(z0, z1 + 1):
                (x0, y0), (x1, y1) = _tile(w, n, z), _tile(e - 1e-9, s + 1e-9, z)
                for x, y in itertools.product(range(x0, x1 + 1), range(y0, y1 + 1)):
                    lo0, lo1, la1, la0 = x / 2 ** z * 360 - 180, (x + 1) / 2 ** z * 360 - 180, lat_y(y, z), lat_y(y + 1, z)
                    win = from_bounds(lo0, la0, lo1, la1, ds.transform)  # lat/lon lineal; las filas se pasan a Mercator abajo
                    a = ds.read(1, window=win, out_shape=(512, 256), boundless=True, fill_value=0, resampling=Resampling.mode)
                    rows = [min(511, int((la1 - lat_y(y + (v + .5) / 256, z)) / (la1 - la0) * 512)) for v in range(256)]
                    a = a[rows]
                    if not a.any():
                        continue
                    p = out / str(z) / str(x) / f"{y}.png"
                    p.parent.mkdir(parents=True, exist_ok=True)
                    Image.fromarray(a.astype(np.uint8), "L").save(p, optimize=True)
                    n_files += 1
                    size += p.stat().st_size
    (out / "index.json").write_text(json.dumps({"z": [z0, z1], "bounds": bounds}))
    print(f"{n_files} teselas de cobertura del suelo z{z0}-{z1} -> {out} ({size / 2 ** 20:.1f} MB)")


def main():
    ap = argparse.ArgumentParser(description="Datos reales del mundo de Pocket Endurance")
    sub = ap.add_subparsers(dest="cmd", required=True)
    f = sub.add_parser("fetch", help="descarga relieve, OpenStreetMap y aeropuertos")
    f.add_argument("--landcover", action="store_true", help="incluye ESA WorldCover (grande)")
    f.add_argument("--force", action="store_true", help="vuelve a bajar también lo que ya está")
    sub.add_parser("airports", help="regenera web/airports.js")
    sub.add_parser("terrain", help="genera web/terrain.js (relieve + OSM alrededor del circuito)")
    sub.add_parser("cities", help="genera web/cities.js (ciudades + rutas por carretera con OSRM)")
    sub.add_parser("landcover", help="genera web/landcover/ (clases de ESA WorldCover por teselas)")
    a = ap.parse_args()
    if a.cmd == "fetch":
        fetch(a.landcover, a.force)
    elif a.cmd == "terrain":
        build_terrain()
    elif a.cmd == "cities":
        build_cities()
    elif a.cmd == "landcover":
        build_landcover()
    else:
        build_airports()


if __name__ == "__main__":
    main()
