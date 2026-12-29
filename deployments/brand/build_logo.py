#!/usr/bin/env python3
"""Builds the OrbitalPay brand assets (SVG sources) into deployments/brand.

Run:  python3 deployments/brand/build_logo.py
Then: node deployments/brand/render_logo.mjs   (Playwright -> PNGs + preview sheet)
"""
from __future__ import annotations

import base64
import math
from pathlib import Path

HERE = Path(__file__).resolve().parent
FONT = HERE / "fonts" / "plus-jakarta-sans-latin.woff2"

# Brand palette (matches web/src/app/globals.css)
INDIGO = "#4F46E5"
VIOLET = "#7C3AED"
EMERALD = "#10B981"
INK = "#0A0F1E"


def rotate(x: float, y: float, cx: float, cy: float, deg: float) -> tuple[float, float]:
    a = math.radians(deg)
    dx, dy = x - cx, y - cy
    return (
        cx + dx * math.cos(a) - dy * math.sin(a),
        cy + dx * math.sin(a) + dy * math.cos(a),
    )


def mark_defs(prefix: str, cx: float, cy: float, rx: float, ry: float, rot: float,
              core_r: float, ring_w: float, gap: float, dot_r: float, dot_t: float,
              ring_color: str, core_fill: str) -> tuple[str, str, tuple[float, float]]:
    """Returns (defs, mark_group, dot_center) for the orbit mark."""
    # satellite position: on the ellipse at local angle dot_t (negative = upper half)
    lx = cx + rx * math.cos(math.radians(dot_t))
    ly = cy + ry * math.sin(math.radians(dot_t))
    dx, dy = rotate(lx, ly, cx, cy, rot)

    # bottom-arc endpoints of the ellipse, trimmed to the zone around the sphere
    def pt(t: float) -> tuple[float, float]:
        return (cx + rx * math.cos(math.radians(t)), cy + ry * math.sin(math.radians(t)))

    band = ring_w + 2 * gap
    # t where the ellipse leaves the sphere
    inner = (core_r * core_r - ry * ry) / (rx * rx - ry * ry)
    t_cross = math.degrees(math.acos(math.sqrt(max(inner, 0.0))))  # from the right extreme
    t0, t1 = 90 - t_cross - 10, 90 + t_cross + 10
    p0, p1 = pt(t0), pt(t1)

    defs = f"""
    <radialGradient id="{prefix}core" cx="0.36" cy="0.3" r="0.92">
      <stop offset="0" stop-color="{core_fill}"/>
      <stop offset="0.7" stop-color="{core_fill}"/>
      <stop offset="1" stop-color="#E6E9FF"/>
    </radialGradient>
    <radialGradient id="{prefix}dot" cx="0.34" cy="0.28" r="0.9">
      <stop offset="0" stop-color="#B7F7DD"/>
      <stop offset="0.32" stop-color="#34D399"/>
      <stop offset="0.72" stop-color="{EMERALD}"/>
      <stop offset="1" stop-color="#047857"/>
    </radialGradient>
    <radialGradient id="{prefix}dotGlow" cx="{dx:.2f}" cy="{dy:.2f}" r="{dot_r * 3.3:.1f}" gradientUnits="userSpaceOnUse">
      <stop offset="0" stop-color="#34D399" stop-opacity="0.5"/>
      <stop offset="0.4" stop-color="#34D399" stop-opacity="0.16"/>
      <stop offset="1" stop-color="#34D399" stop-opacity="0"/>
    </radialGradient>
    <mask id="{prefix}ringGap" maskUnits="userSpaceOnUse" x="0" y="0" width="512" height="512">
      <rect width="512" height="512" fill="#fff"/>
      <circle cx="{dx:.2f}" cy="{dy:.2f}" r="{dot_r + gap + 1:.1f}" fill="#000"/>
    </mask>
    <mask id="{prefix}sphereGap" maskUnits="userSpaceOnUse" x="0" y="0" width="512" height="512">
      <rect width="512" height="512" fill="#fff"/>
      <g transform="rotate({rot} {cx} {cy})">
        <path d="M {p0[0]:.2f} {p0[1]:.2f} A {rx} {ry} 0 0 0 {p1[0]:.2f} {p1[1]:.2f}" fill="none" stroke="#000" stroke-width="{band:.1f}" stroke-linecap="butt"/>
      </g>
    </mask>
    <clipPath id="{prefix}lowerClip">
      <rect x="-40" y="{cy}" width="592" height="320" transform="rotate({rot} {cx} {cy})"/>
    </clipPath>"""

    group = f"""
    <g transform="rotate({rot} {cx} {cy})" mask="url(#{prefix}ringGap)">
      <ellipse cx="{cx}" cy="{cy}" rx="{rx}" ry="{ry}" fill="none" stroke="{ring_color}" stroke-width="{ring_w}"/>
    </g>
    <circle cx="{cx}" cy="{cy}" r="{core_r}" fill="url(#{prefix}core)" mask="url(#{prefix}sphereGap)"/>
    <g transform="rotate({rot} {cx} {cy})" clip-path="url(#{prefix}lowerClip)">
      <ellipse cx="{cx}" cy="{cy}" rx="{rx}" ry="{ry}" fill="none" stroke="{ring_color}" stroke-width="{ring_w}"/>
    </g>
    <circle cx="{dx:.2f}" cy="{dy:.2f}" r="{dot_r * 3.3:.1f}" fill="url(#{prefix}dotGlow)"/>
    <circle cx="{dx:.2f}" cy="{dy:.2f}" r="{dot_r}" fill="url(#{prefix}dot)"/>"""
    return defs, group, (dx, dy)


def icon_svg() -> str:
    defs, mark, _ = mark_defs(
        prefix="ic", cx=256, cy=256, rx=206, ry=46, rot=-24,
        core_r=92, ring_w=24, gap=11, dot_r=24, dot_t=-38, ring_color="#FFFFFF", core_fill="#FFFFFF",
    )
    return f"""<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512" role="img" aria-label="OrbitalPay">
  <defs>
    <linearGradient id="icTile" x1="64" y1="24" x2="452" y2="492" gradientUnits="userSpaceOnUse">
      <stop offset="0" stop-color="#5B4DF6"/>
      <stop offset="0.52" stop-color="#6B3DEB"/>
      <stop offset="1" stop-color="#8C4EF6"/>
    </linearGradient>
    <radialGradient id="icSheen" cx="156" cy="86" r="340" gradientUnits="userSpaceOnUse">
      <stop offset="0" stop-color="#C7D2FE" stop-opacity="0.40"/>
      <stop offset="0.5" stop-color="#C7D2FE" stop-opacity="0.05"/>
      <stop offset="1" stop-color="#C7D2FE" stop-opacity="0"/>
    </radialGradient>{defs}
  </defs>
  <rect x="16" y="16" width="480" height="480" rx="112" fill="url(#icTile)"/>
  <rect x="16" y="16" width="480" height="480" rx="112" fill="url(#icSheen)"/>
  <rect x="17.5" y="17.5" width="477" height="477" rx="110.5" fill="none" stroke="#FFFFFF" stroke-opacity="0.16" stroke-width="2"/>{mark}
</svg>
"""


def mark_svg() -> str:
    """Mark only (no tile) for dark surfaces."""
    defs, mark, _ = mark_defs(
        prefix="mk", cx=256, cy=256, rx=222, ry=50, rot=-24,
        core_r=100, ring_w=26, gap=12, dot_r=26, dot_t=-38, ring_color="#FFFFFF", core_fill="#FFFFFF",
    )
    return f"""<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512" role="img" aria-label="OrbitalPay mark">
  <defs>{defs}
  </defs>{mark}
</svg>
"""


def lockup_svg(dark: bool, tagline: str | None) -> str:
    font_b64 = base64.b64encode(FONT.read_bytes()).decode()
    ink = "#FFFFFF" if dark else "#0B1020"
    pay = "#A5B4FC" if dark else "#4F46E5"
    sub = "#94A3B8" if dark else "#64748B"

    defs, mark, _ = mark_defs(
        prefix="lk", cx=256, cy=256, rx=206, ry=46, rot=-24,
        core_r=92, ring_w=24, gap=11, dot_r=24, dot_t=-38, ring_color="#FFFFFF", core_fill="#FFFFFF",
    )
    tile_defs = f"""
    <linearGradient id="lkTile" x1="64" y1="24" x2="452" y2="492" gradientUnits="userSpaceOnUse">
      <stop offset="0" stop-color="#5B4DF6"/>
      <stop offset="0.52" stop-color="#6B3DEB"/>
      <stop offset="1" stop-color="#8C4EF6"/>
    </linearGradient>
    <radialGradient id="lkSheen" cx="156" cy="86" r="340" gradientUnits="userSpaceOnUse">
      <stop offset="0" stop-color="#C7D2FE" stop-opacity="0.40"/>
      <stop offset="0.5" stop-color="#C7D2FE" stop-opacity="0.05"/>
      <stop offset="1" stop-color="#C7D2FE" stop-opacity="0"/>
    </radialGradient>"""

    if tagline:
        tag_y = 372
        tag = (
            f'<text x="424" y="{tag_y}" font-family="\'Plus Jakarta Sans\'" font-weight="700" '
            f'font-size="38" letter-spacing="11.5" fill="{sub}">{tagline}</text>'
        )
        h = 520
    else:
        tag = ""
        h = 440

    return f"""<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 {h}" width="1600" height="{h}" role="img" aria-label="OrbitalPay">
  <defs>
    <style>
      @font-face {{
        font-family: 'Plus Jakarta Sans';
        font-weight: 200 800;
        font-style: normal;
        src: url(data:font/woff2;base64,{font_b64}) format('woff2');
      }}
    </style>{tile_defs}{defs}
  </defs>
  <g transform="translate(24, 48) scale(0.83)">{mark}</g>
  <rect x="24" y="48" width="0" height="0" fill="none"/>
  <text x="424" y="{300 if tagline else 292}" font-family="'Plus Jakarta Sans'" font-weight="800"
        font-size="196" letter-spacing="-5.5" fill="{ink}">Orbital<tspan fill="{pay}">Pay</tspan></text>
  {tag}
</svg>
"""


def lockup_tile_svg(dark: bool, tagline: str | None) -> str:
    """Lockup whose icon is the full gradient tile."""
    font_b64 = base64.b64encode(FONT.read_bytes()).decode()
    ink = "#FFFFFF" if dark else "#0B1020"
    pay = "#A5B4FC" if dark else "#4F46E5"
    sub = "#94A3B8" if dark else "#64748B"
    defs, mark, _ = mark_defs(
        prefix="lt", cx=256, cy=256, rx=206, ry=46, rot=-24,
        core_r=92, ring_w=24, gap=11, dot_r=24, dot_t=-38, ring_color="#FFFFFF", core_fill="#FFFFFF",
    )
    tile_defs = """
    <linearGradient id="ltTile" x1="64" y1="24" x2="452" y2="492" gradientUnits="userSpaceOnUse">
      <stop offset="0" stop-color="#5B4DF6"/>
      <stop offset="0.52" stop-color="#6B3DEB"/>
      <stop offset="1" stop-color="#8C4EF6"/>
    </linearGradient>
    <radialGradient id="ltSheen" cx="156" cy="86" r="340" gradientUnits="userSpaceOnUse">
      <stop offset="0" stop-color="#C7D2FE" stop-opacity="0.40"/>
      <stop offset="0.5" stop-color="#C7D2FE" stop-opacity="0.05"/>
      <stop offset="1" stop-color="#C7D2FE" stop-opacity="0"/>
    </radialGradient>"""
    if tagline:
        h = 480
        tag = (
            f'<text x="404" y="366" font-family="\'Plus Jakarta Sans\'" font-weight="700" '
            f'font-size="36" letter-spacing="10.5" fill="{sub}">{tagline}</text>'
        )
        text_y = 288
    else:
        h = 400
        tag = ""
        text_y = 278
    return f"""<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 {h}" width="1600" height="{h}" role="img" aria-label="OrbitalPay">
  <defs>
    <style>
      @font-face {{
        font-family: 'Plus Jakarta Sans';
        font-weight: 200 800;
        font-style: normal;
        src: url(data:font/woff2;base64,{font_b64}) format('woff2');
      }}
    </style>{tile_defs}{defs}
  </defs>
  <g transform="translate(48, 64) scale(0.64)">
    <rect x="16" y="16" width="480" height="480" rx="112" fill="url(#ltTile)"/>
    <rect x="16" y="16" width="480" height="480" rx="112" fill="url(#ltSheen)"/>
    <rect x="17.5" y="17.5" width="477" height="477" rx="110.5" fill="none" stroke="#FFFFFF" stroke-opacity="0.16" stroke-width="2"/>
    {mark}
  </g>
  <text x="404" y="{text_y}" font-family="'Plus Jakarta Sans'" font-weight="800"
        font-size="188" letter-spacing="-5.2" fill="{ink}">Orbital<tspan fill="{pay}">Pay</tspan></text>
  {tag}
</svg>
"""


def main() -> None:
    files = {
        "orbitalpay-icon.svg": icon_svg(),
        "orbitalpay-mark.svg": mark_svg(),
        "orbitalpay-lockup-dark.svg": lockup_tile_svg(dark=True, tagline=None),
        "orbitalpay-lockup-dark-tagline.svg": lockup_tile_svg(dark=True, tagline="ON-CHAIN SPEND LIMITS FOR AI AGENTS"),
        "orbitalpay-lockup-light.svg": lockup_tile_svg(dark=False, tagline=None),
        "orbitalpay-lockup-light-tagline.svg": lockup_tile_svg(dark=False, tagline="ON-CHAIN SPEND LIMITS FOR AI AGENTS"),
    }
    for name, content in files.items():
        (HERE / name).write_text(content)
        print(f"wrote {name} ({len(content) // 1024} KB)")


if __name__ == "__main__":
    main()
