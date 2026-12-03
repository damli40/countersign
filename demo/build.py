#!/usr/bin/env python3
"""Build demo/index.html: one file, script inlined, so the page is a single request."""
import pathlib, sys
here = pathlib.Path(__file__).resolve().parent
repo = sys.argv[1] if len(sys.argv) > 1 else "https://github.com/damli40/dealer-gate"
html = (here / "src" / "page.html").read_text().replace("/*ENS_LITE*/", (here / "src" / "ens-lite.js").read_text()).replace("__REPO__", repo)
(here / "index.html").write_text(html)
docs = here.parent / "docs"; docs.mkdir(exist_ok=True); (docs / "index.html").write_text(html)  # GitHub Pages serves docs/
print("index.html", len(html.encode()), "bytes")
