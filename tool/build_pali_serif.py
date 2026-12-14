"""Build TPR Serif from the bundled OFL sources. Run with Python + fonttools."""
from pathlib import Path
from unicodedata import normalize

from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.ttLib import TTFont
from fontTools.ttLib.tables.TupleVariation import TupleVariation
from fontTools.varLib.instancer import instantiateVariableFont

ROOT = Path(__file__).resolve().parents[1] / "assets/fonts/reader"
LETTERS = "ṃṇḍṭḷṅṁṂṆḌṬḶṄṀ"


def build(suffix):
    font = TTFont(ROOT / f"Lora{suffix}.ttf", recalcTimestamp=False, lazy=False)
    font.ensureDecompiled()
    italic = bool(suffix)
    glyf = font["glyf"]
    # Optical centres at the baseline, in the original 1000-unit em.
    centres = dict(zip("mndtlMNDTL",
                       [390, 264, 259, 156, 109, 396, 350, 320, 282, 236] if italic
                       else [449, 304, 305, 221, 132, 464, 381, 365, 320, 290]))
    order = font.getGlyphOrder().copy()
    for letter in LETTERS:
        base, accent = normalize("NFD", letter)
        above = accent == "\u0307"
        mark = "uni0307" if above else "dotbelowcomb"
        x = centres[base] + (95 if italic and above else 0)
        dx = x - round((glyf[mark].xMin + glyf[mark].xMax) / 2)
        dy = 200 if above and base.isupper() else 0
        name = f"uni{ord(letter):04X}"
        pen = TTGlyphPen(glyf)
        pen.addComponent(base, (1, 0, 0, 1, 0, 0))
        pen.addComponent(mark, (1, 0, 0, 1, dx, dy))
        glyph = pen.glyph()
        glyph.components[0].flags |= 0x200  # USE_MY_METRICS
        glyf[name] = glyph
        order.append(name)
        font["hmtx"][name] = font["hmtx"][base]
        # The last four variation points contain the base advance metrics.
        variations = font["gvar"].variations
        variations[name] = []
        for delta in variations[base]:
            phantom = delta.coordinates[-4:]
            shift = round((phantom[1] or (0, 0))[0] / 2)
            variations[name].append(TupleVariation(
                delta.axes.copy(), [(0, 0), (shift, 0), *phantom]))
        widths = font["HVAR"].table.AdvWidthMap.mapping
        widths[name] = widths[base]
        for table in font["cmap"].tables:
            if table.isUnicode() and table.format in (4, 12):
                table.cmap[ord(letter)] = name
    font.setGlyphOrder(order)
    # Keep upstream copyright, trademark and license. Rename the derivative.
    for record in font["name"].names:
        if record.nameID in (1, 3, 4, 6, 16, 21, 25):
            family = "TPRSerif" if record.nameID in (3, 6, 25) else "TPR Serif"
            record.string = record.toUnicode().replace("Lora", family).encode(record.getEncoding())
    path = ROOT / f"TPRSerif{suffix}.ttf"
    font.save(path)
    for weight in (400, 550, 700):
        face = instantiateVariableFont(TTFont(path), {"wght": weight})
        for letter in LETTERS:
            name = face.getBestCmap()[ord(letter)]
            base = normalize("NFD", letter)[0]
            assert face["hmtx"][name][0] == face["hmtx"][base][0]
            dot = face["glyf"][name].components[1]
            shape = face["glyf"][dot.glyphName]
            centre = dot.x + (shape.xMin + shape.xMax) / 2
            assert face["glyf"][base].xMin < centre < face["glyf"][base].xMax


if __name__ == "__main__":
    for style in ("", "-Italic"):
        build(style)
