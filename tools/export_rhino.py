# Plundertectonics GLB exporter for Rhino 7 (IronPython).
# Exports the model in small parts so Rhino never locks up for long.
#
# Usage inside Rhino (EditPythonScript, or via the MCP connector):
#   paste/run this file once (defines the functions), then:
#   export_part("site")          # one part per run; uses Rhino's stored render meshes
#   export_part("site", True)    # also mesh objects that have no stored render mesh
#   ...
#   write_manifest()              # after all parts
#
# Layers are selected by NAME (not visibility), so hidden layers still export.
import Rhino, json, array, math, struct, time
import Rhino.Geometry as rg
import scriptcontext as sc
from collections import defaultdict

PROJECT = r"C:\Users\Jack\Downloads\GitHub\Plundertectonics Render"
OUT = PROJECT + "\\models"
OFF = (-45.0, 414.0, 0.0)          # recentres the site near the origin (Rhino units, meters)
MAX_FACES_PER_OBJECT = 40000        # anything denser is re-meshed coarser

# ── Layer -> material ─────────────────────────────────────────────────────────
def mat_for(p):
    if p.startswith("Layer 06::glass::"): return "glass_green"
    if p in ("Layer 06::X mullion", "Layer 06::Y mullions", "Layer 06::Z mullions"): return "aluminum_light"
    if p == "Layer 06::columns" or p.startswith("Layer 06::columns::"): return "aluminum_light"
    if p == "Site Plan::Building": return "aluminum_light"
    if p == "Layer 06::led": return "led_red"
    if p in ("Dougong Trellis::Arms", "Dougong Trellis::Beams", "Dougong Trellis::Ang"): return "aluminum_dark"
    if p in ("Dougong Trellis::Cap Blocks", "Dougong Trellis::Columns"): return "walnut_black"
    if p in ("Layer 06::floorplate", "Layer 06::core"): return "paint_offwhite"
    if p == "Courts" or p.startswith("Courts::"): return "gravel_pea"
    if p == "stairs": return "tezontle_black"
    # if p == "Site Plan::Retaining wall": return "tezontle_black"   # skipped for now (too dense)
    if p == "SiteTOPO": return "grass"
    if p in ("Site Plan::Sidewalk", "Site Plan"): return "concrete"
    return None

# ── Parts: which top-level layers go into each file ──────────────────────────
def _under(prefix):
    return lambda p: p == prefix or p.startswith(prefix + "::")
PARTS = {
    "site":     {"static": True,  "layers": lambda p: p in ("Layer 06::floorplate", "Layer 06::core", "Site Plan", "Site Plan::Sidewalk",
                                                          "Site Plan::Building", "SiteTOPO", "stairs") or _under("Courts")(p)},
    "columns":  {"static": False, "layers": lambda p: p in ("Layer 06::columns::Left", "Layer 06::columns::Right")},
    "trellis":  {"static": False, "layers": lambda p: p.startswith("Dougong Trellis::")},
    "facade_units":     {"static": False, "layers": lambda p: p.split("::")[0] in ("Facade 01", "Facade 02") and len(p.split("::")) == 2},
    "facade_overhangs": {"static": False, "layers": lambda p: p.startswith("Facade 01::Overhang::") or p.startswith("Facade 02::Overhang::")},
    "facade_railings":  {"static": False, "layers": lambda p: p.startswith("Facade 01::Railing::") or p.startswith("Facade 02::Railing::")},
}

def _mp(tol):
    mp = rg.MeshingParameters()
    mp.SimplePlanes = True
    mp.RefineGrid = False
    mp.JaggedSeams = False
    mp.GridAngle = math.radians(20)
    mp.Tolerance = tol
    mp.MinimumEdgeLength = 0.001
    return mp
MP_FINE, MP_COARSE, MP_VERY = _mp(0.05), _mp(0.25), _mp(1.0)

def cached_mesh(g):
    """Use the render mesh Rhino already stored in the file (no meshing = no hangs)."""
    try:
        if isinstance(g, rg.Extrusion):
            return g.GetMesh(rg.MeshType.Render)
        if isinstance(g, rg.Brep):
            m = rg.Mesh()
            for f in g.Faces:
                fm = f.GetMesh(rg.MeshType.Render)
                if fm is None: return None
                m.Append(fm)
            return m if m.Faces.Count else None
    except Exception:
        return None
    return None

def to_mesh(g, log, label, allow_meshing=False):
    if isinstance(g, rg.Mesh): return g.DuplicateMesh()
    m = cached_mesh(g)
    if m is not None and m.Faces.Count:
        return m.DuplicateMesh()
    b = None
    if isinstance(g, rg.Extrusion): b = g.ToBrep()
    elif isinstance(g, rg.Brep): b = g
    elif isinstance(g, rg.Surface): b = g.ToBrep()
    if b is None: return None
    if not allow_meshing:
        log.append("SKIPPED (no cached render mesh): %s" % label)
        return None
    log.append("meshed (no cached mesh): %s" % label)
    for mp in (MP_COARSE, MP_VERY):
        ms = rg.Mesh.CreateFromBrep(b, mp)
        if not ms: continue
        m = rg.Mesh()
        for x in ms: m.Append(x)
        if m.Faces.Count <= MAX_FACES_PER_OBJECT or mp is MP_VERY:
            return m
    return None

def _all_objects():
    s = Rhino.DocObjects.ObjectEnumeratorSettings()
    s.HiddenObjects = True; s.LockedObjects = True; s.NormalObjects = True
    s.IncludeLights = False; s.IncludeGrips = False
    # skip objects hidden individually (Hide command); layer visibility doesn't matter
    return [o for o in doc.Objects.GetObjectList(s) if not o.IsHidden]

def build(mesh, offset, bbox):
    mesh.Faces.ConvertQuadsToTriangles()
    mesh.Normals.ComputeNormals()
    mesh.Compact()
    ex = [bbox.Max.X - bbox.Min.X, bbox.Max.Y - bbox.Min.Y, bbox.Max.Z - bbox.Min.Z]
    V = list(mesh.Vertices.ToFloatArray()); N = list(mesh.Normals.ToFloatArray())
    F = list(mesh.Faces.ToIntArray(True))
    n = len(V) // 3
    pos = array.array('f', [0.0]) * (3 * n); nor = array.array('f', [0.0]) * (3 * n); uv = array.array('f', [0.0]) * (2 * n)
    ox, oy, oz = offset
    mn = [1e30] * 3; mx = [-1e30] * 3
    for i in range(n):
        x = V[3*i]; y = V[3*i+1]; z = V[3*i+2]
        a = x - ox; b = z - oz; c = -(y - oy)
        pos[3*i] = a; pos[3*i+1] = b; pos[3*i+2] = c
        if a < mn[0]: mn[0] = a
        if a > mx[0]: mx[0] = a
        if b < mn[1]: mn[1] = b
        if b > mx[1]: mx[1] = b
        if c < mn[2]: mn[2] = c
        if c > mx[2]: mx[2] = c
        nx = N[3*i]; ny = N[3*i+1]; nz = N[3*i+2]
        nor[3*i] = nx; nor[3*i+1] = nz; nor[3*i+2] = -ny
        ax_, ay_, az_ = abs(nx), abs(ny), abs(nz)
        if az_ >= ax_ and az_ >= ay_: p0, p1, e0, e1 = x, y, ex[0], ex[1]
        elif ay_ >= ax_:              p0, p1, e0, e1 = x, z, ex[0], ex[2]
        else:                         p0, p1, e0, e1 = y, z, ex[1], ex[2]
        if e1 > e0: p0, p1 = p1, p0          # U runs along the longer extent (wood grain, brushing)
        uv[2*i] = p0; uv[2*i+1] = p1
    idx = array.array('I', F)
    return pos, nor, uv, idx, [float(v) for v in mn], [float(v) for v in mx]

def write_glb(path, items):
    mats = sorted(set(it[1] for it in items))
    gl = {"asset": {"version": "2.0", "generator": "Plundertectonics Rhino exporter"},
          "scene": 0, "scenes": [{"nodes": []}], "nodes": [], "meshes": [], "materials": [{"name": m} for m in mats],
          "accessors": [], "bufferViews": [], "buffers": []}
    chunks = []; off = [0]
    def add_view(data, target):
        s = data.tostring()
        gl["bufferViews"].append({"buffer": 0, "byteOffset": off[0], "byteLength": len(s), "target": target})
        chunks.append(s); off[0] += len(s)
        pad = (4 - len(s) % 4) % 4
        if pad: chunks.append("\x00" * pad); off[0] += pad
        return len(gl["bufferViews"]) - 1
    for (name, mat, pos, nor, uv, idx, mn, mx) in items:
        nv = len(pos) // 3; a0 = len(gl["accessors"])
        gl["accessors"].append({"bufferView": add_view(pos, 34962), "componentType": 5126, "count": nv, "type": "VEC3", "min": mn, "max": mx})
        gl["accessors"].append({"bufferView": add_view(nor, 34962), "componentType": 5126, "count": nv, "type": "VEC3"})
        gl["accessors"].append({"bufferView": add_view(uv, 34962), "componentType": 5126, "count": nv, "type": "VEC2"})
        gl["accessors"].append({"bufferView": add_view(idx, 34963), "componentType": 5125, "count": len(idx), "type": "SCALAR"})
        gl["meshes"].append({"name": name, "primitives": [{"attributes": {"POSITION": a0, "NORMAL": a0+1, "TEXCOORD_0": a0+2}, "indices": a0+3, "material": mats.index(mat)}]})
        gl["nodes"].append({"name": name, "mesh": len(gl["meshes"]) - 1})
        gl["scenes"][0]["nodes"].append(len(gl["nodes"]) - 1)
    binb = "".join(chunks)
    gl["buffers"].append({"byteLength": len(binb)})
    js = json.dumps(gl, separators=(",", ":")); js += " " * ((4 - len(js) % 4) % 4)
    f = open(path, "wb")
    f.write(struct.pack("<III", 0x46546C67, 2, 12 + 8 + len(js) + 8 + len(binb)))
    f.write(struct.pack("<II", len(js), 0x4E4F534A)); f.write(js)
    f.write(struct.pack("<II", len(binb), 0x004E4942)); f.write(binb)
    f.close()
    return 12 + 16 + len(js) + len(binb)

# Rhino Z-up -> glTF Y-up:  new = (x, z, -y).  R = C M C^T  via index permutation.
_P = (0, 2, 1, 3); _S = (1, 1, -1, 1)
def convert_xform(X):
    M = [[X[i, j] for j in range(4)] for i in range(4)]
    M[0][3] -= OFF[0]; M[1][3] -= OFF[1]; M[2][3] -= OFF[2]
    out = []
    for b in range(4):            # column-major for Babylon thin instances
        for a in range(4):
            out.append(_S[a] * _S[b] * M[_P[a]][_P[b]])
    return out

def export_part(part, allow_meshing=False):
    t0 = time.time()
    spec = PARTS[part]; sel = spec["layers"]; log = []
    items = []; stats = {}
    if spec["static"]:
        groups = defaultdict(rg.Mesh)
        for o in _all_objects():
            p = doc.Layers[o.Attributes.LayerIndex].FullPath
            if not sel(p) or mat_for(p) is None: continue
            if o.ObjectType in (Rhino.DocObjects.ObjectType.Curve, Rhino.DocObjects.ObjectType.InstanceReference): continue
            m = to_mesh(o.Geometry, log, p, allow_meshing)
            if m: groups[p].Append(m)
        for p, m in groups.items():
            if m.Vertices.Count == 0: continue
            items.append(("S|" + p, mat_for(p)) + build(m, OFF, m.GetBoundingBox(True)))
            stats[p] = m.Faces.Count
        size = write_glb(OUT + "\\" + part + ".glb", items)
        info = {"part": part, "glb": part + ".glb", "defs": {}}
    else:
        inst = defaultdict(list)
        for o in _all_objects():
            if o.ObjectType != Rhino.DocObjects.ObjectType.InstanceReference: continue
            p = doc.Layers[o.Attributes.LayerIndex].FullPath
            if sel(p): inst[o.InstanceDefinition.Name].append(o.InstanceXform)
        buf = array.array('f'); defs = {}
        for dn in sorted(inst):
            d = doc.InstanceDefinitions.Find(dn)
            layers = defaultdict(rg.Mesh)
            for g in d.GetObjects():
                if g.ObjectType == Rhino.DocObjects.ObjectType.Curve: continue
                p = doc.Layers[g.Attributes.LayerIndex].FullPath
                if mat_for(p) is None: continue      # clips etc. are skipped here
                m = to_mesh(g.Geometry, log, dn + "/" + p, allow_meshing)
                if m: layers[p].Append(m)
            start = len(buf) // 16
            for X in inst[dn]: buf.extend(convert_xform(X))
            defs[dn] = {"start": start, "count": len(inst[dn]), "parts": []}
            for p, m in layers.items():
                if m.Vertices.Count == 0: continue
                name = "I|" + dn + "|" + p
                items.append((name, mat_for(p)) + build(m, (0, 0, 0), m.GetBoundingBox(True)))
                defs[dn]["parts"].append(name)
                stats[name] = "%d tris x %d" % (m.Faces.Count, len(inst[dn]))
        size = write_glb(OUT + "\\" + part + ".glb", items)
        f = open(OUT + "\\" + part + ".bin", "wb"); f.write(buf.tostring()); f.close()
        info = {"part": part, "glb": part + ".glb", "bin": part + ".bin", "defs": defs}
    f = open(OUT + "\\" + part + ".json", "w"); f.write(json.dumps(info, indent=1)); f.close()
    print "%s: %.2f MB, %d meshes, %.1f s" % (part, size / 1e6, len(items), time.time() - t0)
    for l in log: print "  " + l
    return stats

def write_manifest(parts=None):
    parts = parts or ["site", "columns", "trellis", "facade_units", "facade_overhangs", "facade_railings"]
    man = {"version": int(time.time()), "offset_rhino": OFF, "axes": "+X east, +Y up, -Z north", "parts": parts}
    f = open(OUT + "\\manifest.json", "w"); f.write(json.dumps(man, indent=1)); f.close()
    print "manifest:", parts

# keep the functions available for the next runs in this Rhino session
sc.sticky["px_export_part"] = export_part
sc.sticky["px_write_manifest"] = write_manifest
