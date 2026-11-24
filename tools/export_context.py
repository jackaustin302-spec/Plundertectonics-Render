# Plundertectonics CONTEXT exporter for Rhino 7 (IronPython).
# Run inside YIWU_SITE_context_7.3dm (the city model). Read-only on the Rhino
# file: it only writes models/context.glb and models/context.json.
#
# Usage: run this file, then call  export_context()
#
# What it takes (a square centred on the site, see HALF):
#   - buildings at least MIN_H tall whose centre is inside the square
#   - the temple, the street lamps
#   - ground surfaces (roads, lots, sidewalks, park, water, barriers), trimmed
#     to the square, with the site itself cut out
import Rhino, json, array, struct, time
import Rhino.Geometry as rg
import scriptcontext as sc
doc = sc.doc

PROJECT = r"C:\Users\Jack\Downloads\GitHub\Plundertectonics Render"
OUT = PROJECT + "\\models"

APP_OFF = (-45.0, 414.0, 0.0)          # same OFF as export_rhino.py (building file)
# City file -> building file. Building::Site here is the same mesh outline as
# SiteTOPO in the building file (both 340.0 x 229.3 m), so a pure shift.
SHIFT = (-276.93130, 213.90684, 0.0)
OFF = (APP_OFF[0] - SHIFT[0], APP_OFF[1] - SHIFT[1], APP_OFF[2] - SHIFT[2])

SITE_LAYER = "Building::Site"
HALF = 500.0            # 1000 m square
MIN_H = 20.0            # minimum building height (m)
SITE_MARGIN = 5.0       # ground is cut out this far around the site
GROUND_DROP = 0.25      # city ground sits slightly lower so the app's own site paving shows on top

BUILDING_LAYERS = ["01_BUILDINGS::01_buildings_gen", "01_BUILDINGS::02_park_buildings",
                   "01_BUILDINGS::03_photo-based_buildings"]
ALWAYS = [("01_BUILDINGS::05_temple", "context_massing", "temple"),
          ("02_STREET-OBJ::02_street-lamps", "aluminum_dark", "lamps")]
GROUND = [("00_SURFACES::01_road", "asphalt", "road"),
          ("00_SURFACES::02_building_lot", "context_ground", "lots"),
          ("00_SURFACES::06_sidewalks", "concrete", "sidewalks"),
          ("00_SURFACES::03_park", "grass", "park"),
          ("00_SURFACES::04_water", "water", "water"),
          ("00_SURFACES::05_barrier", "context_massing", "barrier")]


def _objs(layer):
    i = doc.Layers.FindByFullPath(layer, -1)
    if i < 0: return []
    return [o for o in (doc.Objects.FindByLayer(doc.Layers[i]) or [])
            if not o.IsHidden and isinstance(o.Geometry, rg.Mesh)]


def build(mesh, offset, bbox):
    # identical to export_rhino.py: Rhino Z-up -> glTF Y-up, UVs in meters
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
        if e1 > e0: p0, p1 = p1, p0
        uv[2*i] = p0; uv[2*i+1] = p1
    idx = array.array('I', F)
    return pos, nor, uv, idx, [float(v) for v in mn], [float(v) for v in mx]


def write_glb(path, items):
    mats = sorted(set(it[1] for it in items))
    gl = {"asset": {"version": "2.0", "generator": "Plundertectonics context exporter"},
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


def export_context():
    t0 = time.time()
    site = _objs(SITE_LAYER)
    sb = rg.BoundingBox.Empty
    for o in site: sb.Union(o.Geometry.GetBoundingBox(True))
    cx = (sb.Min.X + sb.Max.X) / 2; cy = (sb.Min.Y + sb.Max.Y) / 2
    sq = (cx - HALF, cx + HALF, cy - HALF, cy + HALF)
    hole = (sb.Min.X - SITE_MARGIN, sb.Max.X + SITE_MARGIN, sb.Min.Y - SITE_MARGIN, sb.Max.Y + SITE_MARGIN)
    def in_sq(p): return sq[0] <= p.X <= sq[1] and sq[2] <= p.Y <= sq[3]
    def in_hole(p): return hole[0] <= p.X <= hole[1] and hole[2] <= p.Y <= hole[3]

    groups = {}; stats = {}
    def add(key, mat, m):
        if key not in groups: groups[key] = (mat, rg.Mesh())
        groups[key][1].Append(m)
        stats[key] = stats.get(key, 0) + 1

    for L in BUILDING_LAYERS:
        for o in _objs(L):
            b = o.Geometry.GetBoundingBox(False)
            if in_sq(b.Center) and not in_hole(b.Center) and (b.Max.Z - max(b.Min.Z, -1.0)) >= MIN_H:
                add("buildings", "context_massing", o.Geometry.DuplicateMesh())
    for L, mat, key in ALWAYS:
        for o in _objs(L):
            if in_sq(o.Geometry.GetBoundingBox(False).Center):
                add(key, mat, o.Geometry.DuplicateMesh())
    for L, mat, key in GROUND:
        for o in _objs(L):
            m = o.Geometry
            drop = [i for i in range(m.Faces.Count)
                    if not in_sq(m.Faces.GetFaceCenter(i)) or in_hole(m.Faces.GetFaceCenter(i))]
            if len(drop) == m.Faces.Count: continue
            d = m.DuplicateMesh()
            if drop: d.Faces.DeleteFaces(drop)
            d.Compact()
            d.Translate(0, 0, -GROUND_DROP)
            add(key, mat, d)

    items = []; tris = 0
    for key in sorted(groups):
        mat, m = groups[key]
        if m.Faces.Count == 0: continue
        items.append(("S|context::" + key, mat) + build(m, OFF, m.GetBoundingBox(True)))
        tris += len(items[-1][5]) // 3
    size = write_glb(OUT + "\\context.glb", items)
    f = open(OUT + "\\context.json", "w")
    f.write(json.dumps({"part": "context", "glb": "context.glb", "defs": {}}, indent=1)); f.close()
    print "context: %.2f MB, %d triangles, %.1f s" % (size / 1e6, tris, time.time() - t0)
    for k in sorted(stats): print "  %-10s %d objects" % (k, stats[k])

sc.sticky["px_export_context"] = export_context
