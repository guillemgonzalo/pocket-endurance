"""Sirve el juego (carpeta web/) en local y abre el navegador."""
import argparse
import functools
import http.server
import webbrowser

from . import WEB


def main():
    ap = argparse.ArgumentParser(description="Arranca Pocket Endurance en local")
    ap.add_argument("--port", type=int, default=8000)
    ap.add_argument("--no-open", action="store_true", help="no abrir el navegador")
    a = ap.parse_args()
    handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(WEB))
    with http.server.ThreadingHTTPServer(("127.0.0.1", a.port), handler) as httpd:
        url = f"http://localhost:{a.port}"
        print(f"Pocket Endurance en {url}  (Ctrl+C para parar)")
        if not a.no_open:
            webbrowser.open(url)
        try:
            httpd.serve_forever()
        except KeyboardInterrupt:
            print("\nServidor parado.")


if __name__ == "__main__":
    main()
