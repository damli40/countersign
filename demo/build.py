#!/usr/bin/env python3
"""Build demo/index.html and docs/index.html: the check script inlined, so the live check runs
before any design file loads. The design kit's files (demo/src/assets) are copied beside each page."""
import pathlib, shutil, sys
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
assets = here / "src" / "assets"
docs = here.parent / "docs"; docs.mkdir(exist_ok=True)  # GitHub Pages serves docs/
for out in (here, docs):
    (out / "index.html").write_text(html)
    shutil.rmtree(out / "assets", ignore_errors=True)
    shutil.copytree(assets, out / "assets")
kit = sum(p.stat().st_size for p in assets.rglob("*") if p.is_file())
print("index.html", len(html.encode()), "bytes; assets", kit, "bytes")
