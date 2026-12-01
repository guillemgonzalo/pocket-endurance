"""Serves the game (web/ folder) locally and opens the browser."""
import argparse
import functools
import http.server
import webbrowser

from . import WEB


def main():
    ap = argparse.ArgumentParser(description="Run Pocket Endurance locally")
    ap.add_argument("--port", type=int, default=8000)
    ap.add_argument("--no-open", action="store_true", help="do not open the browser")
    a = ap.parse_args()
    handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(WEB))
    with http.server.ThreadingHTTPServer(("127.0.0.1", a.port), handler) as httpd:
        url = f"http://localhost:{a.port}"
        print(f"Pocket Endurance at {url}  (Ctrl+C to stop)")
        if not a.no_open:
            webbrowser.open(url)
        try:
            httpd.serve_forever()
        except KeyboardInterrupt:
            print("\nServer stopped.")


if __name__ == "__main__":
    main()
