"""Prepare temporary Latin-script font samples for startup_lab.cjs. Never ship."""
from pathlib import Path

from fontTools import subset

base = Path("build/observability-release/assets/assets/fonts/reader")
out = Path("build/load-lab/fonts")
out.mkdir(parents=True, exist_ok=True)
for src in base.glob("*.ttf"):
    if src.name.startswith(("GentiumPlus", "Inter", "TPRSerif")):
        subset.main([
            str(src),
            "--output-file=" + str(out / src.name),
            "--unicodes=U+0000-036F,U+1D00-1EFF,U+2000-206F,U+20A0-20CF,"
            "U+2100-22FF,U+25A0-26FF,U+2C60-2C7F,U+A720-A7FF,U+AB30-AB6F,"
            "U+FEFF,U+FFFD",
            "--layout-features=*",
        ])

