"""Draws the app's icons from the design's own shapes.

Writes one white-on-clear PNG per icon, size and line weight to assets/design/icons/, and the
registry src/ui/primitives/kitIcons.ts that Icon reads. Shapes are copied from the Penpot file
"Shazlo app - new design": the icon sheet (page "00 - Cover & Kit", Kit / Icons), and the screens
where they draw a shape differently. Line weights are the ones the screens use: they stay the same
in dp whatever the size, so each size needs its own picture.

Run from app-expo (needs Pillow):  python scripts/kit-icons.py
"""

import pathlib
import re

from PIL import Image, ImageDraw

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = ROOT / "assets" / "design" / "icons"
REGISTRY = ROOT / "src" / "ui" / "primitives" / "kitIcons.ts"

DENSITY = 4  # pixels per dp in the PNG
SUPERSAMPLE = 4  # drawn this much larger, then scaled down, for smooth edges


def circle(cx, cy, r):
    k = 0.5523 * r
    return (
        f"M{cx + r},{cy}C{cx + r},{cy + k},{cx + k},{cy + r},{cx},{cy + r}"
        f"C{cx - k},{cy + r},{cx - r},{cy + k},{cx - r},{cy}"
        f"C{cx - r},{cy - k},{cx - k},{cy - r},{cx},{cy - r}"
        f"C{cx + k},{cy - r},{cx + r},{cy - k},{cx + r},{cy}Z"
    )


def rounded_rect(x, y, w, h, r):
    k = r * (1 - 0.5523)
    a, b = x + w, y + h
    return (
        f"M{x + r},{y}L{a - r},{y}C{a - k},{y},{a},{y + k},{a},{y + r}"
        f"L{a},{b - r}C{a},{b - k},{a - k},{b},{a - r},{b}"
        f"L{x + r},{b}C{x + k},{b},{x},{b - k},{x},{b - r}"
        f"L{x},{y + r}C{x},{y + k},{x + k},{y},{x + r},{y}Z"
    )


def sheet(left, top, d):
    """A path as the icon sheet has it, in page coordinates: moved to its own 24 box."""

    def move(match):
        return f"{float(match[1]) - left:g},{float(match[2]) - top:g}"

    return (24, [re.sub(r"(-?[\d.]+),(-?[\d.]+)", move, d)])


EYE = (
    "M97.5,1546C99.5,1541.5,103,1539.5,107,1539.5C111,1539.5,114.5,1541.5,116.5,1546"
    "C114.5,1550.5,111,1552.5,107,1552.5C103,1552.5,99.5,1550.5,97.5,1546"
    "M107,1549C108.66,1549,110,1547.66,110,1546C110,1544.34,108.66,1543,107,1543"
    "C105.34,1543,104,1544.34,104,1546C104,1547.66,105.34,1549,107,1549"
)
REFRESH = (
    "M1100.5,1476C1100.5,1479.58,1097.98,1482.66,1094.47,1483.36C1090.96,1484.06,1087.44,1482.19,1086.07,1478.88"
    "C1084.7,1475.58,1085.86,1471.76,1088.83,1469.77C1091.8,1467.78,1095.77,1468.17,1098.3,1470.7"
    "M1100.5,1468.5L1100.5,1473L1096,1473"
)

# name: (box size the coordinates are in, [paths])
SHAPES = {
    "bookmark": sheet(37, 1464, "M43.5,1467.5L54.5,1467.5L54.5,1484.5L49,1480.6L43.5,1484.5L43.5,1467.5Z"),
    "heart": sheet(
        95,
        1464,
        "M107,1484C107,1484,99,1479.4,99,1473.6C98.45,1471.39,99.79,1469.15,102,1468.6"
        "C104.21,1468.05,106.45,1469.39,107,1471.6C107.55,1469.39,109.79,1468.05,112,1468.6"
        "C114.21,1469.15,115.55,1471.39,115,1473.6C115,1479.4,107,1484,107,1484Z",
    ),
    # Two paths, so that the filled bag fills its body and leaves the handle open.
    "bag": (
        24,
        ["M5,8L19,8L18,20L6,20L5,8Z", "M9,8L9,7C9,5.34,10.34,4,12,4C13.66,4,15,5.34,15,7L15,8"],
    ),
    "x": sheet(211, 1464, "M229,1470L217,1482M217,1470L229,1482"),
    "plus": sheet(269, 1464, "M281,1469L281,1483M274,1476L288,1476"),
    # Not on the sheet: the bag's quantity stepper.
    "minus": (24, ["M5,12L19,12"]),
    "back": sheet(327, 1464, "M342,1469L335,1476L342,1483"),
    "chevR": sheet(385, 1464, "M394,1470L400,1476L394,1482"),
    "arrowR": sheet(443, 1464, "M448,1476L462,1476M456,1470L462,1476L456,1482"),
    "arrowL": sheet(501, 1464, "M520,1476L506,1476M512,1470L506,1476L512,1482"),
    "arrowU": sheet(559, 1464, "M571,1483L571,1469M565,1475L571,1469L577,1475"),
    "arrowD": sheet(617, 1464, "M629,1469L629,1483M623,1477L629,1483L635,1477"),
    # As S-10 draws it: two slider lines, each with its knob.
    "filter": (
        18,
        [
            "M3,5.25L9.75,5.25M12.75,5.25L15,5.25M3,12.75L5.25,12.75M8.25,12.75L15,12.75",
            circle(11.25, 5.25, 1.5),
            circle(6.75, 12.75, 1.5),
        ],
    ),
    "star": sheet(
        733,
        1464,
        "M745,1467.5L747.6,1472.9L753.5,1473.6L749.2,1477.7L750.3,1483.6L745,1480.7L739.7,1483.6"
        "L740.8,1477.7L736.5,1473.6L742.4,1472.9L745,1467.5Z",
    ),
    "share": sheet(
        791,
        1464,
        "M804.5,1468.5L812,1475.5L804.5,1482.5L804.5,1478.6C799.6,1478.6,796.3,1480.1,794,1483.5"
        "C794.9,1478.4,797.9,1473.6,804.5,1472.6L804.5,1468.5Z",
    ),
    "check": sheet(849, 1464, "M854,1476.5L858.5,1481L868,1471.5"),
    "hand": sheet(
        907,
        1464,
        "M916,1475L916,1469.5C916,1468.67,916.67,1468,917.5,1468C918.33,1468,919,1468.67,919,1469.5"
        "L919,1474.5L923.6,1475.4C924.5,1475.6,925.1,1476.5,925,1477.4L924.4,1482.5"
        "C924.3,1483.4,923.5,1484,922.6,1484L918.3,1484C917.7,1484,917.2,1483.7,916.9,1483.2"
        "L913.4,1477.4C913,1476.7,913.2,1475.8,913.9,1475.4C914.5,1475,915.3,1475.2,915.7,1475.7L916,1476",
    ),
    "pinch": sheet(
        965,
        1464,
        "M969,1468L974,1473M969,1468L969,1472M969,1468L973,1468M985,1484L980,1479M985,1484L985,1480M985,1484L981,1484",
    ),
    "mail": sheet(
        1023,
        1464,
        "M1026.5,1470L1043.5,1470L1043.5,1482L1026.5,1482L1026.5,1470M1026.5,1470.5L1035,1476.5L1043.5,1470.5",
    ),
    "refresh": sheet(1081, 1464, REFRESH),
    # S-36's Return items button draws the sheet's refresh.
    "returns": sheet(1081, 1464, REFRESH),
    "send": sheet(
        1139,
        1464,
        "M1160,1467L1149.5,1477.5M1160,1467L1153.5,1485L1149.5,1477.5L1142,1473.5L1160,1467",
    ),
    "pencil": sheet(
        1197,
        1464,
        "M1201,1484L1205,1484L1216,1473L1212,1469L1201,1480L1201,1484M1210.5,1470.5L1214.5,1474.5",
    ),
    "trash": sheet(
        1255,
        1464,
        "M1259.5,1471L1274.5,1471M1265,1475L1265,1481M1269,1475L1269,1481M1261,1471L1262,1484L1272,1484L1273,1471"
        "M1264,1471L1264,1468L1270,1468L1270,1471",
    ),
    "pin": sheet(
        1313,
        1464,
        "M1325,1485C1325,1485,1319,1479.4,1319,1474C1319,1470.69,1321.69,1468,1325,1468"
        "C1328.31,1468,1331,1470.69,1331,1474C1331,1479.4,1325,1485,1325,1485M1325,1476"
        "C1326.1,1476,1327,1475.1,1327,1474C1327,1472.9,1326.1,1472,1325,1472C1323.9,1472,1323,1472.9,1323,1474"
        "C1323,1475.1,1323.9,1476,1325,1476",
    ),
    "clock": sheet(
        1371,
        1464,
        "M1383,1485C1387.97,1485,1392,1480.97,1392,1476C1392,1471.03,1387.97,1467,1383,1467"
        "C1378.03,1467,1374,1471.03,1374,1476C1374,1480.97,1378.03,1485,1383,1485M1383,1471.5L1383,1476L1386,1478",
    ),
    "box": sheet(
        37,
        1534,
        "M40.5,1541.5L49,1537.5L57.5,1541.5L57.5,1550.5L49,1554.5L40.5,1550.5L40.5,1541.5"
        "M40.5,1541.5L49,1545.5L57.5,1541.5M49,1545.5L49,1554.5",
    ),
    "eye": sheet(95, 1534, EYE),
    # Not on the sheet: the eye, struck through, for a shown password.
    "eyeOff": sheet(95, 1534, EYE + "M99,1538L115,1554"),
    "wifiOff": sheet(
        153,
        1534,
        "M156,1537L174,1555M161.5,1550.2C163.44,1548.29,166.56,1548.29,168.5,1550.2M158,1546.6"
        "C159.49,1545.02,161.46,1543.96,163.6,1543.6M172,1546.6C171.17,1545.85,170.23,1545.24,169.2,1544.8"
        "M155,1543C156.32,1541.96,157.81,1541.15,159.4,1540.6M175,1543"
        "C172.26,1540.7,168.78,1539.46,165.2,1539.5M165,1554L165,1554.1",
    ),
    "signout": sheet(
        211,
        1534,
        "M221,1538.5L216.5,1538.5L216.5,1553.5L221,1553.5M226,1542L230,1546L226,1550M230,1546L220.5,1546",
    ),
    "doc": sheet(
        269,
        1534,
        "M275,1537L283,1537L288,1542L288,1555L275,1555L275,1537M283,1537L283,1542L288,1542"
        "M278,1547L285,1547M278,1551L283,1551",
    ),
    "help": sheet(
        327,
        1534,
        "M339,1555C343.97,1555,348,1550.97,348,1546C348,1541.03,343.97,1537,339,1537"
        "C334.03,1537,330,1541.03,330,1546C330,1550.97,334.03,1555,339,1555M336.6,1543.4"
        "C336.63,1542.17,337.54,1541.15,338.76,1540.98C339.97,1540.81,341.13,1541.55,341.49,1542.72"
        "C341.85,1543.9,341.3,1545.16,340.2,1545.7C339.5,1546,339,1546.6,339,1547.3L339,1547.7"
        "M339,1550.9L339,1551",
    ),
    "chat": sheet(
        385,
        1534,
        "M389,1538.5L405,1538.5L405,1550L393.5,1550L389,1554L389,1538.5M393,1543L401,1543M393,1546.5L398,1546.5",
    ),
    "info": sheet(
        443,
        1534,
        "M455,1555C459.97,1555,464,1550.97,464,1546C464,1541.03,459.97,1537,455,1537"
        "C450.03,1537,446,1541.03,446,1546C446,1550.97,450.03,1555,455,1555M455,1545L455,1550.5"
        "M455,1541.6L455,1541.7",
    ),
    "warn": sheet(
        501,
        1534,
        "M513,1537.5L522.5,1554L503.5,1554L513,1537.5Z M513,1544L513,1548.5M513,1551.3L513,1551.4",
    ),
    "lock": sheet(
        559,
        1534,
        "M564.5,1545L577.5,1545L577.5,1554.5L564.5,1554.5L564.5,1545M567.5,1545L567.5,1541.5"
        "C567.5,1539.57,569.07,1538,571,1538C572.93,1538,574.5,1539.57,574.5,1541.5L574.5,1545",
    ),
    "image": sheet(
        617,
        1534,
        "M621,1539L637,1539L637,1553L621,1553L621,1539M621,1549.5L626,1544.5L631,1549.5"
        "M630,1547.5L633,1544.5L637,1548.5M632.5,1542.5L632.5,1542.6",
    ),
    # S-24 draws three solid dots.
    "more": (24, [circle(5, 12, 1.9), circle(12, 12, 1.9), circle(19, 12, 1.9)]),
    "search": sheet(
        733,
        1534,
        "M743.5,1551C747.09,1551,750,1548.09,750,1544.5C750,1540.91,747.09,1538,743.5,1538"
        "C739.91,1538,737,1540.91,737,1544.5C737,1548.09,739.91,1551,743.5,1551M748.5,1549.5L753.5,1554.5",
    ),
    # As the deck's top bar draws it (S-10): a head over rounded shoulders.
    "profile": (28, [circle(14, 8.17, 4.67), rounded_rect(4.67, 15.4, 18.67, 9.1, 3.9)]),
    "insta": sheet(
        849,
        1534,
        "M853,1538L869,1538L869,1554L853,1554L853,1538M861,1550C863.21,1550,865,1548.21,865,1546"
        "C865,1543.79,863.21,1542,861,1542C858.79,1542,857,1543.79,857,1546C857,1548.21,858.79,1550,861,1550"
        "M866,1541L866,1541.1",
    ),
    # The next three are not on the sheet; drawn to match it.
    "contrast": (24, [circle(12, 12, 9), "M12,3C16.97,3,21,7.03,21,12C21,16.97,16.97,21,12,21Z"]),
    "copy": (24, [rounded_rect(9, 9, 11, 11, 0.5), "M15,5L15,4L4,4L4,15L5,15"]),
    "external": (24, ["M18,13.5L18,19.5L4.5,19.5L4.5,6L10.5,6", "M14,4.5L19.5,4.5L19.5,10M19.5,4.5L11,13"]),
}

# (name, size in dp, line weight in dp). The first one listed for a size is the default there.
LINE = """
bookmark 26 1.6, 22 1.7, 18 1.7, 15 1.8, 30 1.6, 48 2
heart 26 1.6, 32 1.6, 22 1.7
bag 26 1.6, 26 1.8, 18 1.8, 30 1.6, 38 1.8, 44 2
x 24 1.8, 20 1.8, 18 1.8, 16 2, 13 2, 40 2.2, 44 2.2
plus 16 1.8, 18 1.8, 22 1.6
minus 18 1.8
back 24 2
chevR 20 1.6, 18 1.6
arrowR 22 1.8
arrowL 22 1.8
arrowU 22 1.8, 13 2
arrowD 22 1.8
filter 18 1.8
star 26 1.6
share 26 1.6
check 14 2, 14 1.8, 14 3, 15 3, 13 2, 40 2.2
hand 28 1.6
pinch 24 1.6
mail 32 1.8, 24 1.6
refresh 18 1.8
returns 18 1.8, 13 2
send 18 1.8
pencil 20 1.7, 15 1.8, 22 1.6
trash 20 1.7, 22 1.6
pin 18 1.6, 22 1.6, 30 1.6
clock 16 1.8, 13 2
box 22 1.6, 18 1.8, 13 2, 30 1.6
eye 22 1.6, 13 2
eyeOff 22 1.6
wifiOff 17 1.8
signout 22 1.6, 18 1.8
doc 22 1.6
help 22 1.6
chat 22 1.6, 26 1.6
info 14 1.6, 15 1.6, 22 1.6, 28 1.6
warn 15 1.8, 26 1.8
lock 14 1.8, 15 1.8
image 18 1.8, 22 1.6
search 26 1.8, 22 1.8, 18 1.8
profile 28 1.5
insta 26 1.6
contrast 22 1.6
copy 26 1.6
external 18 1.8
"""

# (name, size, line weight around the fill). 0 is a plain solid shape.
FILLED = """
bookmark 26 0, 40 0, 44 0
heart 26 0, 40 0, 44 0
bag 26 1.6
star 14 0, 11 0, 26 0
share 26 0
more 24 0, 26 0
search 26 2.2
"""


def parse(path):
    """A path of M, L, C and Z commands, as [(points, closed)] with curves cut into straight lines."""
    subpaths = []
    points = []
    for command, args in re.findall(r"([MLCZ])([^MLCZ]*)", path):
        values = [float(v) for v in re.findall(r"-?[\d.]+", args)]
        if command == "M":
            if points:
                subpaths.append((points, False))
            points = [(values[0], values[1])]
        elif command == "L":
            points.append((values[0], values[1]))
        elif command == "C":
            (x0, y0), (x1, y1, x2, y2, x3, y3) = points[-1], values
            for i in range(1, 25):
                t = i / 24
                u = 1 - t
                points.append(
                    (
                        u**3 * x0 + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t**3 * x3,
                        u**3 * y0 + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t**3 * y3,
                    )
                )
        elif command == "Z":
            subpaths.append((points + [points[0]], True))
            points = []
    if points:
        subpaths.append((points, False))
    return subpaths


def draw(name, size, weight, filled):
    box, paths = SHAPES[name]
    side = size * DENSITY
    scale = side * SUPERSAMPLE / box
    mask = Image.new("L", (side * SUPERSAMPLE, side * SUPERSAMPLE), 0)
    pen = ImageDraw.Draw(mask)
    width = weight * DENSITY * SUPERSAMPLE
    r = width / 2
    for index, path in enumerate(paths):
        for points, _closed in parse(path):
            at = [(x * scale, y * scale) for x, y in points]
            # The bag's handle stays open, and contrast fills only its right half.
            # The bag keeps its handle open; filled search is only heavier; contrast fills its right half.
            solid = filled and name != "search" and not (name == "bag" and index == 1)
            if (solid and len(at) > 2) or (name == "contrast" and index == 1):
                pen.polygon(at, fill=255)
            if width:
                for a, b in zip(at, at[1:]):
                    pen.line([a, b], fill=255, width=round(width))
                for x, y in at:  # round caps and joins
                    pen.ellipse([x - r, y - r, x + r, y + r], fill=255)
    alpha = mask.resize((side, side), Image.LANCZOS)
    image = Image.new("RGBA", (side, side), (255, 255, 255, 0))
    image.putalpha(alpha)
    return image


def variants(table, filled):
    for line in table.strip().splitlines():
        name, rest = line.split(" ", 1)
        for pair in rest.split(","):
            size, weight = pair.split()
            yield name, int(size), float(weight), filled


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    for old in OUT.glob("*.png"):
        old.unlink()
    registry = {name: [] for name in SHAPES}
    for name, size, weight, filled in [*variants(LINE, False), *variants(FILLED, True)]:
        file = f"{name}{'-filled' if filled else ''}-{size}-{round(weight * 10)}.png"
        draw(name, size, weight, filled).save(OUT / file, optimize=True)
        extra = "filled: true, " if filled else ""
        registry[name].append(
            f"    {{ size: {size}, weight: {weight:g}, {extra}"
            f"source: require('../../../assets/design/icons/{file}') as number }},"
        )
    lines = [
        "/** Generated by scripts/kit-icons.py from the design's shapes. Change that file, not this one. */",
        "export interface KitPicture {",
        "  size: number;",
        "  /** The line's width in dp at that size; 0 for a solid shape. */",
        "  weight: number;",
        "  filled?: boolean;",
        "  source: number;",
        "}",
        "",
        "export const KIT_ICONS = {",
    ]
    for name, entries in registry.items():
        lines += [f"  {name}: [", *entries, "  ],"]
    lines += ["} satisfies Record<string, readonly KitPicture[]>;", ""]
    REGISTRY.write_text("\n".join(lines), encoding="utf-8", newline="\n")
    print(sum(len(e) for e in registry.values()), "pictures for", len(registry), "icons")


if __name__ == "__main__":
    main()
