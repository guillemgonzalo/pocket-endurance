"""Prueba de humo del juego en un Chromium sin pantalla: que cargue y no pete.

    uv run python tests/smoke.py [carpeta_capturas]

Arranca pe-serve en un puerto libre, abre el juego, recorre logística, globo, carrera y todas las vistas
de cámara, y falla (exit 1) si hay errores de JavaScript, ficheros locales que no cargan, pantallas en
negro o un web/updates.json mal formado. Deja capturas en la carpeta (por defecto test-results/).
"""
import json
import re
import socket
import subprocess
import sys
import time
from pathlib import Path

from PIL import Image, ImageStat
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
OUT = Path(sys.argv[1] if len(sys.argv) > 1 else ROOT / "test-results")
SAVE = {"money": 150000, "points": 0,
        "base": {"n": "Charlotte", "cc": "US", "lat": 35.2, "lon": -80.8, "road": 900, "ap": "KCLT", "apKm": 20, "code": "KCLT"}}
errs = []


def check_updates():
    ups = json.loads((ROOT / "web" / "updates.json").read_text(encoding="utf-8"))
    vs = [u["v"] for u in ups]
    for u in ups:
        if not re.fullmatch(r"\d{4}-\d{2}-\d{2}\.\d+", u["v"]) or not u["cambios"] \
                or not all(isinstance(c, str) and c for c in u["cambios"]):
            errs.append(f"updates.json: entrada mal formada {u['v']}")
    key = [(v.split(".")[0], int(v.split(".")[1])) for v in vs]
    if key != sorted(key, reverse=True) or len(set(vs)) != len(vs):
        errs.append("updates.json: versiones repetidas o no ordenadas (la más nueva arriba del todo)")


def click(pg, sel):  # por JS: sin GPU (CI) cada fotograma tarda ~1 s y el click de Playwright caduca
    pg.evaluate("s => document.querySelector(s).click()", sel)


def shot(pg, name):
    path = OUT / f"{name}.png"
    pg.screenshot(path=path, timeout=90000)
    if ImageStat.Stat(Image.open(path).convert("L")).stddev[0] < 8:  # todo de un color: no se ha pintado nada
        errs.append(f"{name}: pantalla vacía")


def main():
    check_updates()
    OUT.mkdir(parents=True, exist_ok=True)
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]
    base = f"http://localhost:{port}"
    srv = subprocess.Popen([sys.executable, "-m", "pocket_endurance.serve", "--no-open", "--port", str(port)],
                           stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        for _ in range(50):
            try:
                socket.create_connection(("127.0.0.1", port), .2).close()
                break
            except OSError:
                time.sleep(.1)
        with sync_playwright() as p:
            # Mac: GPU por Metal (≈ 16 ms/fotograma). Sin GPU (CI Linux): SwiftShader por CPU (≈ 1 s/fotograma)
            if sys.platform == "darwin":
                b = p.chromium.launch(channel="chromium", args=["--use-angle=metal", "--ignore-gpu-blocklist"])
            else:
                b = p.chromium.launch(args=["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"])
            pg = b.new_page(viewport={"width": 960, "height": 600} if sys.platform == "darwin" else {"width": 640, "height": 400})  # CPU: menos píxeles
            pg.on("pageerror", lambda e: errs.append(f"JS: {e}"))
            pg.on("console", lambda m: errs.extend(
                [f"consola: {m.text}"] if m.type == "error" and "Failed to load resource" not in m.text else []))  # red: "response"
            pg.on("response", lambda r: errs.extend(
                [f"HTTP {r.status} {r.url[len(base):]}"] if r.url.startswith(base) and r.status >= 400 else []))

            pg.goto(base)  # partida nueva: sin base, abre logística sobre el globo
            pg.wait_for_function("window.PE", timeout=20000)
            pg.wait_for_timeout(2500)
            shot(pg, "1-nueva")

            pg.evaluate(f"localStorage.setItem('pe-save', JSON.stringify({json.dumps(SAVE)}))")
            pg.reload()
            pg.wait_for_function("window.PE", timeout=20000)
            pg.evaluate("PE.G.view = 'globe'; PE.renderAll()")  # globo y acercar hasta que bajen teselas
            pg.mouse.move(300, 200)
            for _ in range(25):
                pg.mouse.wheel(0, -400)
                pg.wait_for_timeout(120)
            pg.wait_for_timeout(2500)
            shot(pg, "2-globo")

            pg.evaluate("PE.G.view = 'track'; PE.startRace(); PE.renderAll()")
            pg.wait_for_timeout(1500)
            for k in ("map", "aerial", "chase"):
                click(pg, f"[data-vm={k}]")
                pg.wait_for_timeout(1200)
                shot(pg, f"3-{k}")
                if k != "map":
                    click(pg, "[data-reset]")
            n = pg.evaluate("PE.TVS.length")
            for i in range(n):
                click(pg, "[data-vm=tv]")
                pg.wait_for_timeout(300)
            shot(pg, "4-tv")
            if pg.evaluate("PE.G.phase") != "race":
                errs.append("startRace no ha arrancado la carrera")
            b.close()
    finally:
        srv.terminate()
    print("\n".join(errs) or f"OK: sin errores (capturas en {OUT})")
    sys.exit(1 if errs else 0)


if __name__ == "__main__":
    main()
