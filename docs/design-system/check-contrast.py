"""Check the solid sRGB pairs specified in foundations.json."""
import json
from pathlib import Path

tokens = json.loads(Path(__file__).with_name("foundations.json").read_text())


def luminance(hex_color):
    def linear(byte):
        s = byte / 255
        return s / 12.92 if s <= 0.04045 else ((s + 0.055) / 1.055) ** 2.4

    rgb = bytes.fromhex(hex_color.removeprefix("#"))
    return sum(linear(c) * w for c, w in zip(rgb, (0.2126, 0.7152, 0.0722), strict=True))


failed = []
for mode, aliases in {"Paper": tokens["color"], **tokens["modes"]}.items():
    if aliases.keys() != tokens["color"].keys():
        raise SystemExit(f"Role mismatch in {mode}")
    colors = {k: tokens["palette"][v] for k, v in aliases.items()}
    passed = 0
    for pair in tokens["contrast"]:
        fg, bg = pair["fg"], pair["bg"]
        dark, light = sorted(luminance(colors[k]) for k in (fg, bg))
        ratio = (light + 0.05) / (dark + 0.05)
        if ratio < pair["minimum"]:
            failed.append(f"{mode} {fg} on {bg} ({ratio:.3f})")
        else:
            passed += 1
    print(f"{mode}  {passed}/{len(tokens['contrast'])} pairs passed")
if failed:
    raise SystemExit("Below target " + ", ".join(failed))
