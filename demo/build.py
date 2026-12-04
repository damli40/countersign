#!/usr/bin/env python3
"""Build demo/index.html: one file, script inlined, so the page is a single request."""
import pathlib, sys
here = pathlib.Path(__file__).resolve().parent
repo = sys.argv[1] if len(sys.argv) > 1 else "https://github.com/damli40/countersign"
import json
brand = json.loads((here.parent / "ens" / "brand.json").read_text())
settings = {"pins": {brand["brand"]: brand["registry"], **brand.get("lists", {})},
            "minAgeSeconds": brand.get("minAgeSeconds", 3600), "fromBlock": brand["fromBlock"],
            "top": brand["brand"], "defaultList": brand.get("defaultList")}
lite = (here / "src" / "ens-lite.js").read_text()
assert "/*BRAND_JSON*/{ pins: {}, minAgeSeconds: 3600, fromBlock: 0 }" in lite
lite = lite.replace("/*BRAND_JSON*/{ pins: {}, minAgeSeconds: 3600, fromBlock: 0 }", json.dumps(settings))
html = (here / "src" / "page.html").read_text().replace("/*ENS_LITE*/", lite).replace("__REPO__", repo)
(here / "index.html").write_text(html)
docs = here.parent / "docs"; docs.mkdir(exist_ok=True); (docs / "index.html").write_text(html)  # GitHub Pages serves docs/
print("index.html", len(html.encode()), "bytes")
