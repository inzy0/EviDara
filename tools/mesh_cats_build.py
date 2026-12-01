"""Compact MeSH 2026 category file for the Evidence map: data/mesh_cats.json = {descriptor UI: "E02.760|G11.427", ...}
(the first two levels of every tree number of every descriptor). Source: Medical Subject Headings (MeSH) 2026, U.S.
National Library of Medicine (free; credit NLM; no endorsement implied). Reads the parsed copy kept in crewai-lmstudio.
  python tools/mesh_cats_build.py
"""
import ast, gzip, json, pathlib
SRC = pathlib.Path(r"d:/crewai-lmstudio/data/research_library/reference/mesh/mesh_descriptors.jsonl.gz")
OUT = pathlib.Path(__file__).resolve().parents[1] / "data" / "mesh_cats.json"
out = {}
for ln in gzip.open(SRC, "rt", encoding="utf-8"):
    d = json.loads(ln)
    tns = d.get("tree_numbers") or []
    if isinstance(tns, str):
        tns = ast.literal_eval(tns) if tns.startswith("[") else [tns]
    pre = sorted({".".join(t.split(".")[:2]) for t in tns if t})
    if pre:
        out[d["ui"]] = "|".join(pre)
OUT.write_text(json.dumps({"_source": "MeSH 2026, U.S. National Library of Medicine", "cats": out}, separators=(",", ":")), encoding="utf-8")
print(len(out), "descriptors ->", OUT, round(OUT.stat().st_size / 1e6, 2), "MB")
