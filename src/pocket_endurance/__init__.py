"""Pocket Endurance: herramientas del proyecto (servidor local, simulador y datos del mundo)."""
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
WEB = ROOT / "web"
RAW = ROOT / "data" / "raw"
