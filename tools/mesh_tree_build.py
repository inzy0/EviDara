"""Full MeSH 2026 hierarchy for the Evidence map umbrella view: data/mesh_tree.json = {"d": {UI: [name, "tn1|tn2"]}}.
Parents come from tree-number truncation (C26.088.890 -> C26.088 -> C26). Source: Medical Subject Headings (MeSH) 2026,
U.S. National Library of Medicine (free; credit NLM; no endorsement implied).
  python tools/mesh_tree_build.py
"""
import ast, gzip, json, pathlib
SRC = pathlib.Path(r"d:/crewai-lmstudio/data/research_library/reference/mesh/mesh_descriptors.jsonl.gz")
OUT = pathlib.Path(__file__).resolve().parents[1] / "data" / "mesh_tree.json"
d = {}
for ln in gzip.open(SRC, "rt", encoding="utf-8"):
    r = json.loads(ln)
    tns = r.get("tree_numbers") or []
    if isinstance(tns, str):
        tns = ast.literal_eval(tns) if tns.startswith("[") else [tns]
    d[r["ui"]] = [r["name"], "|".join(t for t in tns if t)]
OUT.write_text(json.dumps({"_source": "MeSH 2026, U.S. National Library of Medicine", "d": d}, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
print(len(d), "descriptors ->", OUT, round(OUT.stat().st_size / 1e6, 2), "MB")
