"""Draw the original sheet banner: a compass rose, engraved rays and layered mesas.

Usage: python scripts/art/banner.py banner.svg  (render the SVG at 1800 x 600 for assets/banner.webp)
"""
import math
import random
import sys

W, H, SUN = 1800, 600, (1330, 372)
random.seed(1866)


def ridge(base, height, step, rough, flat):
    """A skyline of mesas: flat tops, steep sides and small broken steps."""
    points, x, y = [], -20, base
    while x < W + 40:
        if random.random() < flat:
            top = base - height * random.uniform(.55, 1)
            width = random.uniform(1.2, 3.4) * step
            points += [(x, y), (x + step * .22, top + height * .22), (x + step * .3, top + height * .08), (x + step * .42, top)]
            points += [(x + width * k / 5, top + random.uniform(-rough, rough)) for k in range(2, 5)]
            x += width
            points += [(x, top + height * .06), (x + step * .1, top + height * .2)]
            y = base - height * random.uniform(0, .2)
            x += step * .34
        else:
            y = base - height * random.uniform(0, .26)
            points.append((x, y))
            x += step * random.uniform(.4, .9)
    return 'M-20 %d L' % (H + 20) + ' '.join(f'{px:.1f},{py:.1f}' for px, py in points) + f' L{W + 40} {H + 20}Z'


def rose(cx, cy, r):
    parts = [f'<circle cx="{cx}" cy="{cy}" r="{r * k:.1f}"/>' for k in (1, .965, .74, .7, .34)]
    for index in range(72):
        angle, inner = math.radians(index * 5), .9 if index % 2 else .85
        parts.append('<path d="M%.1f %.1fL%.1f %.1f"/>' % (cx + r * inner * math.cos(angle), cy + r * inner * math.sin(angle), cx + r * .955 * math.cos(angle), cy + r * .955 * math.sin(angle)))
    for index in range(16):
        angle = math.radians(index * 22.5)
        length, width = (1.12, .13) if index % 4 == 0 else (.74, .1) if index % 2 == 0 else (.52, .06)
        tip = (cx + r * length * math.sin(angle), cy - r * length * math.cos(angle))
        for side in (-1, 1):
            turn = angle + side * math.pi / 8
            base = (cx + r * width * 1.5 * math.sin(turn), cy - r * width * 1.5 * math.cos(turn))
            fill = 'fill="#d99a5b" fill-opacity=".22"' if side > 0 else ''
            parts.append(f'<path {fill} d="M{cx} {cy}L{base[0]:.1f} {base[1]:.1f}L{tip[0]:.1f} {tip[1]:.1f}Z"/>')
    return ''.join(parts)


def rays():
    parts = []
    for index in range(150):
        angle = math.radians(180 + index * 1.2 + random.uniform(-.2, .2))
        start, end = 118 + 14 * (index % 3), 1100
        a = (SUN[0] + start * math.cos(angle), SUN[1] + start * math.sin(angle))
        b = (SUN[0] + end * math.cos(angle), SUN[1] + end * math.sin(angle))
        parts.append(f'<path stroke-width="{2.6 if index % 3 == 0 else 1.1}" d="M{a[0]:.1f} {a[1]:.1f}L{b[0]:.1f} {b[1]:.1f}"/>')
    return ''.join(parts)


def hatching(y0, y1, gap):
    return ''.join(f'<path d="M{x} {y0}l{random.uniform(-30, -10):.0f} {y1 - y0}"/>' for x in range(620, W + 60, gap))


svg = f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" width="{W}" height="{H}">
<defs>
<linearGradient id="sky" x1="0" x2="1"><stop offset="0" stop-color="#1c0e08"/><stop offset=".34" stop-color="#3a1a0c"/><stop offset=".72" stop-color="#6b3413"/><stop offset="1" stop-color="#3f1d0d"/></linearGradient>
<linearGradient id="dusk" x2="0" y2="1"><stop offset="0" stop-color="#0c0f12" stop-opacity=".72"/><stop offset=".6" stop-color="#0c0f12" stop-opacity="0"/><stop offset="1" stop-color="#0c0f12" stop-opacity=".55"/></linearGradient>
<radialGradient id="glow" gradientUnits="userSpaceOnUse" cx="{SUN[0]}" cy="{SUN[1]}" r="620"><stop offset="0" stop-color="#f0b469" stop-opacity=".85"/><stop offset=".3" stop-color="#c4702b" stop-opacity=".42"/><stop offset="1" stop-color="#c4702b" stop-opacity="0"/></radialGradient>
<linearGradient id="left"><stop offset="0" stop-color="#170b07" stop-opacity=".9"/><stop offset=".5" stop-color="#170b07" stop-opacity=".5"/><stop offset=".78" stop-color="#170b07" stop-opacity="0"/></linearGradient>
<linearGradient id="show"><stop offset=".3" stop-color="#000"/><stop offset=".62" stop-color="#fff"/></linearGradient>
<mask id="scene"><rect width="{W}" height="{H}" fill="url(#show)"/></mask>
<filter id="grain"><feTurbulence type="fractalNoise" baseFrequency=".8" numOctaves="2" seed="7"/><feColorMatrix values="0 0 0 0 .9 0 0 0 0 .7 0 0 0 0 .5 0 0 0 .5 -.16"/></filter>
</defs>
<rect width="{W}" height="{H}" fill="url(#sky)"/><rect width="{W}" height="{H}" fill="url(#glow)"/>
<g mask="url(#scene)">
<g stroke="#ffd59a" stroke-opacity=".2" fill="none">{rays()}</g>
<circle cx="{SUN[0]}" cy="{SUN[1]}" r="92" fill="#f3bf78" fill-opacity=".8"/>
<path fill="#5a2a12" d="{ridge(440, 130, 92, 3, .36)}"/>
<path fill="#371809" d="{ridge(500, 96, 120, 4, .34)}"/>
<g stroke="#e0a060" stroke-opacity=".09" stroke-width="2" fill="none">{hatching(420, 600, 15)}</g>
<path fill="#170c08" d="{ridge(560, 60, 160, 4, .4)}"/>
</g>
<rect width="{W}" height="{H}" fill="url(#left)"/>
<g fill="none" stroke="#d99a5b" stroke-opacity=".24" stroke-width="2">{rose(176, 330, 300)}</g>
<rect width="{W}" height="{H}" fill="url(#dusk)"/><rect width="{W}" height="{H}" filter="url(#grain)" opacity=".16"/>
</svg>'''
open(sys.argv[1], 'w', encoding='utf-8').write(svg)
