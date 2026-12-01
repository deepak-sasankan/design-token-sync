"""Generate the Meridian Design System example (dummy data) as a Figma plugin export.

Writes examples/meridian/figma-variables.json (v3.4.0) and
examples/meridian/figma-variables.next.json (the same file after a designer
edits Blue/600 and adds Color/Info), which the README and tests use to show
`dts diff` and live sync. Meridian is a fictional design system.
"""
import json, pathlib

ROOT = pathlib.Path(__file__).resolve().parent.parent / "examples" / "meridian"

def rgb(hex_):
    h = hex_.lstrip("#")
    return {"r": int(h[0:2], 16) / 255, "g": int(h[2:4], 16) / 255, "b": int(h[4:6], 16) / 255, "a": 1}

def build(edited=False):
    cols, vars_ = {}, {}
    def col(cid, name, modes):
        cols[cid] = {"id": cid, "name": name, "modes": [{"modeId": f"{cid}:{i}", "name": m} for i, m in enumerate(modes)],
                     "defaultModeId": f"{cid}:0", "remote": False, "hiddenFromPublishing": False}
    ids = {}
    def var(cid, name, typ, values, scopes=("ALL_SCOPES",), desc=""):
        vid = f"VariableID:{len(vars_) + 1}"
        ids[name] = vid
        modes = cols[cid]["modes"]
        if not isinstance(values, list):
            values = [values] * len(modes)
        vbm = {}
        for m, v in zip(modes, values):
            if isinstance(v, str) and v.startswith("@"):
                v = {"type": "VARIABLE_ALIAS", "id": ids[v[1:]]}
            elif typ == "COLOR" and isinstance(v, str):
                v = rgb(v)
            vbm[m["modeId"]] = v
        vars_[vid] = {"id": vid, "name": name, "key": f"k{len(vars_) + 1}", "variableCollectionId": cid,
                      "resolvedType": typ, "valuesByMode": vbm, "scopes": list(scopes), "description": desc,
                      "hiddenFromPublishing": False, "remote": False}

    col("VariableCollectionId:1", "Primitives", ["Value"])
    P = "VariableCollectionId:1"
    palette = {
        "Blue/100": "#DBEAFE", "Blue/400": "#60A5FA", "Blue/500": "#3B82F6",
        "Blue/600": "#1D4ED8" if edited else "#2563EB", "Blue/700": "#1D4ED8",
        "Violet/400": "#A78BFA", "Violet/500": "#8B5CF6", "Emerald/500": "#10B981",
        "Amber/500": "#F59E0B", "Red/500": "#EF4444", "Slate/50": "#F8FAFC", "Slate/100": "#F1F5F9",
        "Slate/300": "#CBD5E1", "Slate/500": "#64748B", "Slate/700": "#334155", "Slate/800": "#1E293B",
        "Slate/900": "#0F172A", "White": "#FFFFFF", "Black": "#000000",
    }
    if edited:
        palette["Sky/500"] = "#0EA5E9"
    for n, h in palette.items():
        var(P, n, "COLOR", h)

    col("VariableCollectionId:2", "Brand", ["Default"])
    B = "VariableCollectionId:2"
    var(B, "Brand/Coral", "COLOR", "#FF5A5F", desc="Campaign accent")
    var(B, "Brand/Ink", "COLOR", "#111827")

    col("VariableCollectionId:3", "Semantic", ["Light", "Dark", "Brand", "HC"])
    S = "VariableCollectionId:3"
    sem = {
        "Color/Primary":       ["@Blue/600", "@Blue/400", "@Brand/Coral", "@Blue/700"],
        "Color/Primary Hover": ["@Blue/700", "@Blue/500", "@Brand/Ink", "@Black"],
        "Color/Secondary":     ["@Violet/500", "@Violet/400", "@Violet/500", "@Black"],
        "Color/Success":       "@Emerald/500",
        "Color/Warning":       "@Amber/500",
        "Color/Danger":        "@Red/500",
        "Bg/Surface":          ["@White", "@Slate/900", "@White", "@White"],
        "Bg/Canvas":           ["@Slate/50", "@Black", "@Slate/50", "@White"],
        "Text/Default":        ["@Slate/900", "@Slate/50", "@Brand/Ink", "@Black"],
        "Text/Muted":          ["@Slate/500", "@Slate/300", "@Slate/500", "@Black"],
        "Border/Default":      ["@Slate/100", "@Slate/700", "@Slate/100", "@Black"],
    }
    if edited:
        sem["Color/Info"] = ["@Sky/500", "@Sky/500", "@Sky/500", "@Black"]
    for n, v in sem.items():
        var(S, n, "COLOR", v)

    col("VariableCollectionId:4", "Typography", ["Default"])
    T = "VariableCollectionId:4"
    var(T, "Font Family/Display", "STRING", "Syne", ["FONT_FAMILY"])
    var(T, "Font Family/Body", "STRING", "DM Sans", ["FONT_FAMILY"])
    for n, w in {"Display": 800, "Heading": 700, "Medium": 500, "Body": 400}.items():
        var(T, f"Font Weight/{n}", "FLOAT", w, ["FONT_WEIGHT"])
    for n, s in {"SM": 14, "Base": 16, "LG": 20, "XL": 24, "2XL": 32, "4XL": 48}.items():
        var(T, f"Font Size/{n}", "FLOAT", s, ["FONT_SIZE"])
    for n, s in {"Tight": 1.2, "Base": 1.5}.items():
        var(T, f"Line Height/{n}", "FLOAT", s, ["LINE_HEIGHT"])

    col("VariableCollectionId:5", "Spacing", ["Default"])
    SP = "VariableCollectionId:5"
    for s in (4, 8, 16, 24, 32, 48, 64):
        var(SP, f"Space/{s}", "FLOAT", s, ["GAP", "WIDTH_HEIGHT"])
    for n, r in {"SM": 4, "MD": 8, "LG": 16, "Full": 9999}.items():
        var(SP, f"Radius/{n}", "FLOAT", r, ["CORNER_RADIUS"])
    var(SP, "Border/Width", "FLOAT", 1, ["STROKE_FLOAT"])
    var(SP, "Opacity/Disabled", "FLOAT", 40, ["OPACITY"])

    return {"_comment": "Meridian Design System v3.4.0 - fictional dummy data for Design Token Sync examples",
            "meta": {"variableCollections": cols, "variables": vars_}}

ROOT.mkdir(parents=True, exist_ok=True)
for name, edited in (("figma-variables.json", False), ("figma-variables.next.json", True)):
    (ROOT / name).write_text(json.dumps(build(edited), indent=2) + "\n")
    print("wrote", ROOT / name, len(build(edited)["meta"]["variables"]), "variables")
