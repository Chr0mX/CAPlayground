"""Compares a tendies_kit .tendies with CAPlayground's re-export. Usage:
compare.py ORIGINAL EXPORTED [layer:attr:value]   (the optional edit is expected to be the only CAML change)"""
import re
import sys
import zipfile
import xml.etree.ElementTree as ET

NS = "{http://www.apple.com/CoreAnimation/1.0}"
LAYER_ATTRS = ("bounds", "position", "opacity", "zPosition", "anchorPoint", "transform", "backgroundColor")


def transform(v):
    """Drops identity rotations; CAPlayground writes all three axes even when they are zero."""
    if v is None:
        return None
    v = re.sub(r"rotate\(0(?:\.0+)?deg(?:,\s*[-\d.]+){0,3}\)", "", v)
    v = re.sub(r"scale\(1(?:\.0+)?,\s*1(?:\.0+)?(?:,\s*1(?:\.0+)?)?\)", "", v)
    return " ".join(v.split()) or None


def num(v):
    try:
        return tuple(round(float(x), 2) for x in v.replace(",", " ").split())
    except ValueError:
        return v


def ca_dirs(z):
    dirs = sorted({n[: -len("main.caml")] for n in z.namelist() if n.endswith(".ca/main.caml")})
    if not dirs:
        raise SystemExit("no main.caml")
    return dirs


def caml_facts(text):
    root = ET.fromstring(text)
    top = root[0]
    facts = {}
    style = top.find(f"{NS}style")
    if style is not None:
        for d in style.iter(f"{NS}NSDictionary"):
            kv = tuple(sorted((c.tag.replace(NS, ""), num(c.get("value", ""))) for c in d))
            facts.setdefault(("style",), set()).add(kv)
    for el in top.iter():
        tag = el.tag.replace(NS, "")
        name = el.get("name")
        if not name or tag in ("CAEmitterCell",) or el is top:
            continue
        if tag not in ("CALayer", "CATransformLayer", "CAEmitterLayer", "CAReplicatorLayer"):
            continue
        # CAPlayground nests a full-canvas "Root Layer" container under its own root; only its colour matters
        attrs = ("backgroundColor",) if name == "Root Layer" else LAYER_ATTRS
        for a in attrs:
            if a == "transform":
                t = transform(el.get(a))
                if t:
                    facts[(name, a)] = t
            elif el.get(a) is not None:
                facts[(name, a)] = num(el.get(a))
        img = el.find(f"{NS}contents/{NS}CGImage")
        if img is not None:
            facts[(name, "contents")] = img.get("src")
        for an in el.findall(f"{NS}animations/{NS}animation"):
            vals = [num(v.get("value", "")) for v in an.find(f"{NS}values")]
            facts[(name, "anim", an.get("keyPath"))] = (num(an.get("duration")), tuple(vals))
        cells = el.findall(f"{NS}emitterCells/{NS}CAEmitterCell")
        if cells:
            facts[(name, "emitterCells")] = tuple(sorted(
                (c.get("name"), num(c.get("birthRate", "")), num(c.get("lifetime", "")), num(c.get("velocity", "")),
                 num(c.get("scale", "")), c.find(f"{NS}contents/{NS}CGImage").get("src")) for c in cells))
    return facts


def main():
    orig, exp = zipfile.ZipFile(sys.argv[1]), zipfile.ZipFile(sys.argv[2])
    edit = sys.argv[3].split(":") if len(sys.argv) > 3 else None
    problems = []
    ods, eds = ca_dirs(orig), ca_dirs(exp)
    if ods != eds:
        problems.append(f"CA bundle paths changed: {ods} -> {eds}")
    for n in orig.namelist():
        if n.endswith("/") or any(n.startswith(d) for d in ods):
            continue
        if n not in exp.namelist():
            problems.append(f"missing shell file {n}")
        elif orig.read(n) != exp.read(n):
            problems.append(f"shell file changed {n}")
    for d in ods:
        for n in orig.namelist():
            if n.startswith(d + "assets/") and not n.endswith("/"):
                if n not in exp.namelist() or orig.read(n) != exp.read(n):
                    problems.append(f"asset lost or changed {n}")
    expected = {}
    if edit:
        expected[(edit[0], edit[1])] = num(edit[2])
    for d in ods:
        if d not in eds:
            continue
        fo, fe = caml_facts(orig.read(d + "main.caml")), caml_facts(exp.read(d + "main.caml"))
        for k in sorted(set(fo) | set(fe), key=str):
            if k in expected:
                if fe.get(k) != expected[k]:
                    problems.append(f"edit not applied {k}: {fe.get(k)!r} expected {expected[k]!r}")
                expected.pop(k)
                continue
            if fo.get(k) != fe.get(k):
                tag = d.rstrip("/").split("/")[-1]
                if k == ("style",):
                    lost, added = fo.get(k, set()) - fe.get(k, set()), fe.get(k, set()) - fo.get(k, set())
                    problems += [f"[{tag}] style dict lost: {dict(x)}" for x in sorted(lost, key=str)[:20]]
                    problems += [f"[{tag}] style dict added: {dict(x)}" for x in sorted(added, key=str)[:20]]
                else:
                    problems.append(f"[{tag}] {k}: {fo.get(k)!r} -> {fe.get(k)!r}")
    for k, v in expected.items():
        problems.append(f"edit target not found {k}")
    print(f"{sys.argv[2]}: {len(problems)} difference(s)")
    for p in problems:
        print("  " + p)
    sys.exit(1 if problems else 0)


main()
