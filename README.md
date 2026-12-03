# Pocket Endurance

Arcade manager of an endurance racing team, in real time, in the style of Pocket Pilots. Prototype: the 12 Hours of Sebring with the four IMSA classes.

**Play the alpha:** https://guillemgonzalo.github.io/pocket-endurance (published from each GitHub release by `.github/workflows/pages.yml`).

## Getting started

You need [Node.js](https://nodejs.org/) 22 and [uv](https://docs.astral.sh/uv/) (`brew install node uv`).

```bash
cd ~/Documents/pocket_endurance
npm ci               # game tools (dev only, the game itself needs none)
npm run serve        # starts the game at http://localhost:8000 and opens the browser
```

The game (money, transport, race) is saved in that browser and keeps advancing with the page closed. To test without waiting hours: Menu → "Time ×60".

## Commands

| Command | What it does |
| --- | --- |
| `npm run serve` | Serves the game locally (`-- --port 8080 --no-open`) |
| `uv run pe-sim --runs 150` | Balance Monte Carlo: positions, podiums and money by preset |
| `uv run pe-sim --options 150` | Effect of each risky decision on its own |
| `uv run pe-data fetch` | Downloads elevation (AWS Terrain Tiles), OpenStreetMap and OurAirports |
| `uv run pe-data airports` | Rebuilds `web/airports.js` from the downloaded data |
| `uv run pe-data cities` | Rebuilds `web/cities.js` (cities + road km via OSRM, resumable cache) |

## Layout

```
pyproject.toml            uv project: dependencies and commands
src/pocket_endurance/     Python package
  sim.py                  balance simulator
  data.py                 real data download and preparation
web/                      the game: index.html (markup), style.css, js/ (one classic script per topic,
                          loaded in order, no build step), three.js and world data
package.json              game code tools: local server, Prettier, type checks (tsc over JSDoc, globals.d.ts)
scripts/serve.mjs         local game server (Node, no dependencies)
tests/smoke.py            game smoke test in Chromium
.github/workflows/ci.yml  CI: ruff, ty, simulator, Prettier, tsc and smoke test
.githooks/                pre-commit (ruff + ty, Prettier + tsc) and pre-push (simulator + smoke test)
data/raw/                 downloaded data (not committed)
docs/                     data sources and notes
```

## Dependencies

- `pillow`: reads the elevation tiles (Terrarium PNG).
- Group `dev`: `playwright` (in-browser game tests), `ruff` and `ty`.
- npm (dev only, the game itself needs none): `prettier`, `typescript` and `@types/three` 0.128.

## Development

```bash
uv sync --group dev
uv run playwright install chromium
npm ci                                # game code tools
git config core.hooksPath .githooks   # once: checks before every commit and push
```

| Command | What it checks |
| --- | --- |
| `uv run ruff check src tests` | Python lint |
| `uv run ty check src tests` | Python types |
| `npm run format:check` | Game code format (Prettier; `npm run format` fixes it) |
| `npm run check` | Game code types (tsc over the JSDoc in `web/js/`) |
| `uv run python tests/smoke.py` | The game loads and goes through globe, race and every camera without JS errors or missing files; screenshots in `test-results/`. On Mac it uses the GPU (≈ 20 s); without a GPU, the CPU (≈ 2 min) |

Branches: `main` is always playable. Each change goes on its own branch (`feat/…`, `fix/…`) and lands through a pull request (rebase only) once CI passes. Every change the player notices goes at the top of `web/updates.json` (the smoke test checks the format).

## Design document

https://claude.ai/artifact/VQZybCuxfnF9W9MoDqqH94

## License

Code under the [MIT License](LICENSE). The world data keeps its own licences and attributions: see `docs/DATA_SOURCES.md`.
