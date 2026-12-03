"""Pocket Endurance: world data tools."""
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
WEB = ROOT / "web" / "public"  # game data, served as is
SRC = ROOT / "web" / "src"  # game code
RAW = ROOT / "data" / "raw"
