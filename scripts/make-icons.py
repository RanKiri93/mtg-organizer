"""Build the Android launcher icons, splash screens and web favicons from resources/icon-art.jpg."""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
RES = ROOT / 'android/app/src/main/res'
INK = (14, 15, 18)

# The part of the art that shows on the home screen: a square around the face.
VISIBLE_CENTER = (220, 172)
VISIBLE_SIDE = 320

art = Image.open(ROOT / 'resources/icon-art.jpg').convert('RGB')

def window(side):
    """A square of the art around VISIBLE_CENTER; where it runs past the edge, a blurred extension fills in."""
    pad = side
    base = art.resize((art.width + 2 * pad, art.height + 2 * pad), Image.LANCZOS).filter(ImageFilter.GaussianBlur(24))
    base.paste(art, (pad, pad))
    cx, cy = VISIBLE_CENTER[0] + pad, VISIBLE_CENTER[1] + pad
    return base.crop((cx - side // 2, cy - side // 2, cx + side // 2, cy + side // 2))

def masked(img, size, shape):
    big = img.resize((size * 4, size * 4), Image.LANCZOS)
    m = Image.new('L', big.size, 0)
    d = ImageDraw.Draw(m)
    if shape == 'circle':
        d.ellipse((0, 0, big.width - 1, big.height - 1), fill=255)
    else:
        d.rounded_rectangle((0, 0, big.width - 1, big.height - 1), radius=int(big.width * 0.2), fill=255)
    out = Image.new('RGBA', big.size, (0, 0, 0, 0))
    out.paste(big, (0, 0), m)
    return out.resize((size, size), Image.LANCZOS)

visible = window(VISIBLE_SIDE)
# Adaptive icons: the layer is 108dp, of which the launcher shows the middle 72dp.
layer = window(VISIBLE_SIDE * 108 // 72)

for density, scale in {'mdpi': 1, 'hdpi': 1.5, 'xhdpi': 2, 'xxhdpi': 3, 'xxxhdpi': 4}.items():
    d = RES / f'mipmap-{density}'
    layer.resize((round(108 * scale),) * 2, Image.LANCZOS).save(d / 'ic_launcher_foreground.png')
    masked(visible, round(48 * scale), 'square').save(d / 'ic_launcher.png')
    masked(visible, round(48 * scale), 'circle').save(d / 'ic_launcher_round.png')

# Splash screens (Android 11 and older): the round icon on the app's dark background.
for f in sorted(RES.glob('drawable*/splash.png')):
    w, h = Image.open(f).size
    s = Image.new('RGB', (w, h), INK)
    icon = masked(visible, round(min(w, h) * 0.32), 'circle')
    s.paste(icon, ((w - icon.width) // 2, (h - icon.height) // 2), icon)
    s.save(f)

# Web: favicon and home-screen icon.
masked(visible, 64, 'circle').save(ROOT / 'public/favicon.png')
visible.resize((180, 180), Image.LANCZOS).save(ROOT / 'public/apple-touch-icon.png')
print('Icons written.')
