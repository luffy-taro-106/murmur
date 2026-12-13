"""Draws Murmur's app and tray icons. Run: python3 scripts/make-icons.py"""
import os
from PIL import Image, ImageDraw

OUT = os.path.join(os.path.dirname(__file__), '..', 'assets')
os.makedirs(OUT, exist_ok=True)
BARS = [0.34, 0.62, 1.0, 0.62, 0.34]


def bars(draw, size, box, color):
    x0, y0, x1, y1 = box
    n = len(BARS)
    gap = (x1 - x0) / (n * 2 - 1)
    for i, h in enumerate(BARS):
        bx = x0 + i * 2 * gap
        bh = (y1 - y0) * h
        cy = (y0 + y1) / 2
        draw.rounded_rectangle([bx, cy - bh / 2, bx + gap, cy + bh / 2], radius=gap / 2, fill=color)


def app_icon(size=1024):
    scale = 4
    s = size * scale
    img = Image.new('RGBA', (s, s), (0, 0, 0, 0))
    # vertical gradient squircle
    grad = Image.new('RGBA', (s, s))
    top, bottom = (124, 92, 255), (40, 24, 120)
    for y in range(s):
        t = y / s
        grad.paste(tuple(int(top[k] + (bottom[k] - top[k]) * t) for k in range(3)) + (255,), (0, y, s, y + 1))
    mask = Image.new('L', (s, s), 0)
    m = int(s * 0.09)
    ImageDraw.Draw(mask).rounded_rectangle([m, m, s - m, s - m], radius=int(s * 0.2), fill=255)
    img.paste(grad, (0, 0), mask)
    d = ImageDraw.Draw(img)
    bars(d, s, (s * 0.28, s * 0.27, s * 0.72, s * 0.73), (255, 255, 255, 255))
    return img.resize((size, size), Image.LANCZOS)


def tray_icon(size, color):
    scale = 8
    s = size * scale
    img = Image.new('RGBA', (s, s), (0, 0, 0, 0))
    bars(ImageDraw.Draw(img), s, (s * 0.12, s * 0.1, s * 0.88, s * 0.9), color)
    return img.resize((size, size), Image.LANCZOS)


app_icon().save(os.path.join(OUT, 'icon.png'))
app_icon(256).save(os.path.join(OUT, 'icon-256.png'))
tray_icon(16, (0, 0, 0, 255)).save(os.path.join(OUT, 'trayTemplate.png'))
tray_icon(32, (0, 0, 0, 255)).save(os.path.join(OUT, 'trayTemplate@2x.png'))
tray_icon(16, (255, 255, 255, 255)).save(os.path.join(OUT, 'tray.png'))
tray_icon(32, (255, 255, 255, 255)).save(os.path.join(OUT, 'tray@2x.png'))
print('icons written to', os.path.abspath(OUT))
