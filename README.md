# Pocket Endurance

Gestor arcade de un equipo de resistencia, a tiempo real, con el estilo de Pocket Pilots. Prototipo: las 12 Horas de Sebring con las cuatro clases IMSA.

## Puesta en marcha

Necesitas [uv](https://docs.astral.sh/uv/) (`brew install uv`).

```bash
cd ~/Documents/pocket_endurance
uv sync              # crea el entorno .venv con las dependencias
uv run pe-serve      # arranca el juego en http://localhost:8000 y abre el navegador
```

La partida (dinero, viaje, carrera) se guarda en ese navegador y sigue avanzando con la página cerrada. Para probar sin esperar horas: Menú → "Tiempo ×60".

## Comandos

| Comando | Qué hace |
| --- | --- |
| `uv run pe-serve` | Sirve el juego en local (`--port 8080`, `--no-open`) |
| `uv run pe-sim --runs 150` | Monte Carlo de equilibrio: posiciones, podios y dinero por preset |
| `uv run pe-sim --opciones 150` | Efecto de cada decisión arriesgada por separado |
| `uv run pe-data fetch` | Descarga relieve (AWS Terrain Tiles), OpenStreetMap y OurAirports |
| `uv run pe-data fetch --landcover` | Además ESA WorldCover (necesita `uv sync --extra landcover`) |
| `uv run --extra landcover pe-data landcover` | Teselas de cobertura del suelo del planeta (`web/landcover/`) |
| `uv run pe-data airports` | Regenera `web/airports.js` desde los datos descargados |

## Estructura

```
pyproject.toml            proyecto uv: dependencias y comandos
src/pocket_endurance/     paquete de Python
  serve.py                servidor local del juego
  sim.py                  simulador de equilibrio
  data.py                 descarga y preparación de datos reales
web/                      el juego (index.html + three.js + datos del mundo)
tests/smoke.py            prueba de humo del juego en Chromium
.github/workflows/ci.yml  CI: ruff, ty, simulador y prueba de humo
.githooks/                pre-commit (ruff + ty) y pre-push (simulador + prueba de humo)
data/raw/                 datos descargados (no se suben a git)
docs/                     fuentes de datos y notas
```

## Dependencias

- `pillow`: leer las teselas de relieve (PNG Terrarium).
- Extra `landcover`: `rasterio` para ESA WorldCover (GeoTIFF).
- Grupo `dev`: `playwright` (pruebas del juego en navegador), `ruff` y `ty`.

## Desarrollo

```bash
uv sync --group dev
uv run playwright install chromium
git config core.hooksPath .githooks   # una vez: comprueba antes de cada commit y push
```

| Comando | Qué comprueba |
| --- | --- |
| `uv run ruff check src tests` | Lint de Python |
| `uv run ty check src tests` | Tipos de Python |
| `uv run python tests/smoke.py` | El juego carga y recorre globo, carrera y todas las cámaras sin errores de JS ni ficheros que falten; capturas en `test-results/`. En Mac usa la GPU (≈ 20 s); en CI, CPU (≈ 2 min) |

Ramas: `main` siempre jugable. Cada cambio en su rama (`feat/…`, `fix/…`) y entra por pull request cuando la CI pasa. Cada cambio que note el jugador se apunta arriba del todo en `web/updates.json` (la prueba de humo comprueba el formato).

## Documento de diseño

https://claude.ai/artifact/VQZybCuxfnF9W9MoDqqH94
