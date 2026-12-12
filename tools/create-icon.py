"""Encode GPT Studio's supplied logo in the Windows icon sizes."""

from pathlib import Path
from PIL import Image

assets = Path(__file__).resolve().parents[1] / "assets"
sizes = [16, 20, 24, 32, 40, 48, 64, 128, 256]

with Image.open(assets / "gpt-studio.png") as source:
    if source.width != source.height or source.width < max(sizes):
        raise ValueError("Use a square source PNG with at least 256 pixels per side.")
    source.convert("RGBA").save(
        assets / "gpt-studio.ico",
        sizes=[(size, size) for size in sizes],
    )
