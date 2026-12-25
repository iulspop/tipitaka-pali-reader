"""Pack the reader's licensed Gentium glyphs for server-side story thumbnails."""
from base64 import b64encode
from pathlib import Path
from PIL import ImageFont
import json
import sys

alphabet = ''.join(map(chr, range(32, 127))) + "āīūṭḍṇñṅṃṁḷḹḥṛśṣĀĪŪṬḌṆÑṄṂṀḶḸḤṚŚṢ…‘’“”–—·"
fonts = {}
for name, face, size in [('title', 'Italic', 54), ('text', 'Regular', 42),
                         ('meta', 'Regular', 30), ('translation', 'Italic', 38)]:
    font = ImageFont.truetype(f'assets/fonts/reader/GentiumPlus-{face}.ttf', size)
    glyphs = {}
    for char in alphabet:
        mask, (x, y) = font.getmask2(char, mode="L", anchor="ls")
        glyphs[char] = [round(font.getlength(char)), x, y, mask.size[0],
                         b64encode(bytes(mask)).decode()]
    fonts[name] = glyphs
(Path(sys.argv[1]) / 'routing/story-font.json').write_text(json.dumps(fonts, separators=(',', ':')))
