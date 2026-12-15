"""生成 README 头图 assets/readme/hero.svg：左侧标题，右侧点阵沙漏（与 App 首页同一意象）。

用法：python3 scripts/readme_hero.py
"""
from pathlib import Path

W, H = 1200, 400
BG = '#efe6d6'
INK = '#2a2219'
MUTED = '#605241'
ACCENT = '#b0602a'
SANDS = ['#b0602a', '#c47a3c', '#d39a5c', '#a8571f']

COLS, ROWS = 27, 35          # 奇数列：中轴落沙只占一列
PITCH = 8.6
R = 2.9
OX = 812                     # 点阵左上角
OY = 40

mid = ROWS // 2
neck = 1
maxw = COLS // 2 - 1


def half_width(y: int) -> float:
    return neck + (maxw - neck) * abs(y - mid) / mid


def h(x: int, y: int) -> int:
    return (x * 73856093 ^ y * 19349663) & 0xFFFF


dots = []
for y in range(ROWS):
    for x in range(COLS):
        dx = x - COLS // 2
        if y in (0, ROWS - 1):                      # 上下底座
            dots.append((x, y, INK, 1.0))
            continue
        if y in (1, ROWS - 2):
            continue
        w = half_width(y)
        if abs(abs(dx) - round(w)) == 0 and abs(dx) >= 1:   # 玻璃轮廓
            dots.append((x, y, MUTED, 0.45))
            continue
        if abs(dx) >= w:
            continue
        sand = SANDS[h(x, y) % len(SANDS)]
        # 上半：剩下的沙堆在瓶颈上方
        if mid - 7 <= y < mid and abs(dx) < w - 0.5:
            dots.append((x, y, sand, 0.95))
        # 下半：沙丘（中间高两边低）
        elif y > mid:
            pile_top = ROWS - 2 - (9 - abs(dx) * 0.75)
            if y >= pile_top and abs(dx) < w - 0.5:
                dots.append((x, y, sand, 0.95))
            elif dx == 0 and (y - mid) % 2 == 1 and y < pile_top:   # 中轴落沙
                dots.append((x, y, ACCENT, 0.8))

circles = '\n'.join(
    f'    <circle cx="{OX + x * PITCH:.1f}" cy="{OY + y * PITCH:.1f}" r="{R}" fill="{c}"'
    + (f' fill-opacity="{o}"' if o < 1 else '') + '/>'
    for x, y, c, o in dots
)

SERIF = "'Songti SC', 'STSong', 'Noto Serif CJK SC', Georgia, serif"
SANS = "-apple-system, BlinkMacSystemFont, 'PingFang SC', 'Segoe UI', sans-serif"
MONO = "ui-monospace, SFMono-Regular, Menlo, monospace"

svg = f'''<svg xmlns="http://www.w3.org/2000/svg" width="{W}" height="{H}" viewBox="0 0 {W} {H}" role="img" aria-labelledby="title desc">
  <title id="title">流沙 · Sandglass</title>
  <desc id="desc">本地优先的 macOS 与 Windows 多项目推进工作台：专注计时、阶段推进、交付验收与每日复盘。右侧是与 App 首页相同的点阵沙漏。</desc>
  <rect width="{W}" height="{H}" rx="28" fill="{BG}"/>

  <g id="title-block" transform="translate(64 0)">
    <text x="0" y="86" font-family="{MONO}" font-size="18" letter-spacing="3" fill="{ACCENT}">LOCAL-FIRST · macOS + WINDOWS</text>
    <text x="-4" y="190" font-family="{SERIF}" font-size="104" font-weight="700" fill="{INK}">流沙</text>
    <text x="226" y="186" font-family="{SANS}" font-size="44" font-weight="300" fill="{MUTED}">Sandglass</text>
    <text x="0" y="248" font-family="{SANS}" font-size="26" fill="{INK}">把几个长期项目放在一张桌上：</text>
    <text x="0" y="286" font-family="{SANS}" font-size="26" fill="{INK}">专注计时、阶段推进、交付验收与每日复盘，</text>
    <text x="0" y="324" font-family="{SANS}" font-size="26" fill="{INK}">数据只留在你的电脑上。</text>
    <text x="0" y="366" font-family="{MONO}" font-size="18" fill="{MUTED}" fill-opacity="0.8">Tauri 2 · React 19 · SQLite · MIT</text>
  </g>

  <g id="hourglass">
{circles}
  </g>
  <text x="{OX + (COLS - 1) * PITCH / 2:.1f}" y="{OY + ROWS * PITCH + 22:.0f}" text-anchor="middle" font-family="{SERIF}" font-size="18" letter-spacing="6" fill="{MUTED}">沉下来，一粒一粒落定</text>
</svg>
'''
Path('assets/readme/hero.svg').write_text(svg, encoding='utf-8')
print('dots', len(dots))
