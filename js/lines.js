// ─────────────────────────────────────────────────────────────────────────────
// LINE DRAWING TEST (lines-test.html)
// Draws the model as a black-on-white line drawing, live, in the SE axon.
//   · mullions, trellis, railings, LEDs ......... solid ink (geometry = lines)
//   · glass ...................................... hatching whose density comes
//                                                  from a REAL reflection lookup
//   · everything else ............................ blank paper
//   · outlines ................................... edge detection on depth/normals
// Hatch lines are laid out in each face's own frame (metres along the face,
// height), so they stay on the glass while the camera turns. Spacing doubles
// or halves in steps (like a mipmap) so the screen density stays even.
// ─────────────────────────────────────────────────────────────────────────────
(async function () {
  const $ = (id) => document.getElementById(id);
  const status = (t) => { $("status").textContent = t; };

  const canvas = $("c");
  const engine = new BABYLON.Engine(canvas, true, { preserveDrawingBuffer: false, stencil: false, antialias: false });
  const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
  let quality = 1;
  const pxScale = () => quality * dpr;                    // device pixels per CSS pixel
  const applyQuality = () => { engine.setHardwareScalingLevel(1 / pxScale()); };
  applyQuality();

  const scene = new BABYLON.Scene(engine);
  scene.useRightHandedSystem = true;
  scene.clearColor = new BABYLON.Color4(1, 1, 1, 1);
  scene.skipPointerMovePicking = true;
  scene.autoClear = true;

  // Shared settings, read by every material each frame.
  const G = {
    view: new BABYLON.Vector3(0, -1, 0),
    probePos: BABYLON.Vector3.Zero(), boxMin: BABYLON.Vector3.Zero(), boxMax: BABYLON.Vector3.Zero(),
    sun: new BABYLON.Vector3(0.5, 1.0, 0.6).normalize(),
    spacing: 6, strength: 1.6, weight: 1.0, redge: 0.6, flipX: 1, flipZ: 1, debug: 0,
    style: 0, levels: 5,          // style 0 = Tone (v1) · 1 = Hatch (A) · 2 = Glyphs (B)
    glyphCols: 7, glyphRows: 7, glyphOffset: 0, glyphBlend: 0, glyphSteps: 8,
    faces: null
  };
  const INK = [0.07, 0.08, 0.075];

  G.blank = BABYLON.RawTexture.CreateRGBATexture(new Uint8Array([255, 255, 255, 255]), 1, 1, scene);

  // ── Material plugin: replaces the shading of a StandardMaterial ───────────
  // kind: 0 paper · 1 glass · 2 ink · 10 probe building · 11 probe flat tone
  class LinePlugin extends BABYLON.MaterialPluginBase {
    constructor(material, kind, tone) {
      super(material, "LineStyle", 200, { LINESTYLE: false });
      this.kind = kind; this.tone = tone === undefined ? 1 : tone;
      this._enable(true);
    }
    prepareDefines(defines) { defines.LINESTYLE = true; }
    isCompatible(lang) { return lang === BABYLON.ShaderLanguage.GLSL; }
    getClassName() { return "LinePlugin"; }
    getSamplers(samplers) { for (let i = 0; i < 6; i++) samplers.push("lnFace" + i); }
    getUniforms() {
      return {
        ubo: [
          { name: "lnKind", size: 1, type: "float" }, { name: "lnTone", size: 1, type: "float" },
          { name: "lnView", size: 3, type: "vec3" }, { name: "lnProbePos", size: 3, type: "vec3" },
          { name: "lnBoxMin", size: 3, type: "vec3" }, { name: "lnBoxMax", size: 3, type: "vec3" },
          { name: "lnSun", size: 3, type: "vec3" }, { name: "lnHatch", size: 4, type: "vec4" },
          { name: "lnOpt", size: 4, type: "vec4" }, { name: "lnInk", size: 3, type: "vec3" },
          { name: "lnStyle", size: 4, type: "vec4" }, { name: "lnGlyph", size: 4, type: "vec4" }
        ],
        fragment: `#ifdef LINESTYLE
          uniform float lnKind; uniform float lnTone; uniform vec3 lnView; uniform vec3 lnProbePos;
          uniform vec3 lnBoxMin; uniform vec3 lnBoxMax; uniform vec3 lnSun; uniform vec4 lnHatch;
          uniform vec4 lnOpt; uniform vec3 lnInk; uniform vec4 lnStyle; uniform vec4 lnGlyph;
        #endif`
      };
    }
    bindForSubMesh(ubo) {
      ubo.updateFloat("lnKind", this.kind);
      ubo.updateFloat("lnTone", this.tone);
      ubo.updateVector3("lnView", G.view);
      ubo.updateVector3("lnProbePos", G.probePos);
      ubo.updateVector3("lnBoxMin", G.boxMin);
      ubo.updateVector3("lnBoxMax", G.boxMax);
      ubo.updateVector3("lnSun", G.sun);
      // x: spacing px · y: strength · z: half line width px · w: px scale
      ubo.updateFloat4("lnHatch", G.spacing * pxScale(), G.strength, 0.6 * G.weight * pxScale(), pxScale());
      // x: reflected outlines · y: flip X · z: flip Z · w: debug view
      ubo.updateFloat4("lnOpt", G.redge, G.flipX, G.flipZ, G.debug);
      ubo.updateFloat3("lnInk", INK[0], INK[1], INK[2]);
      // x: reflection style · y: tone steps (Hatch) · z: glyph steps · w: spare (colour later)
      ubo.updateFloat4("lnStyle", G.style, G.levels, G.glyphSteps, 0);
      // x: glyph columns per facade unit · y: rows per floor · z: column offset · w: blend
      ubo.updateFloat4("lnGlyph", G.glyphCols, G.glyphRows, G.glyphOffset, G.glyphBlend);
      // only the glass reads the probe; everything else gets a blank texture so a
      // probe face is never read while it is being drawn into
      for (let i = 0; i < 6; i++) ubo.setTexture("lnFace" + i, (this.kind === 1 && G.faces) ? G.faces[i] : G.blank);
    }
    getCustomCode(shaderType) {
      if (shaderType === "vertex") {
        return {
          CUSTOM_VERTEX_DEFINITIONS: `#ifdef LINESTYLE
            varying vec3 vLnAxisA; varying vec3 vLnAxisB; varying vec3 vLnOrigin;
          #endif`,
          CUSTOM_VERTEX_MAIN_END: `#ifdef LINESTYLE
            vLnAxisA = (finalWorld * vec4(1.0, 0.0, 0.0, 0.0)).xyz;
            vLnAxisB = (finalWorld * vec4(0.0, 0.0, 1.0, 0.0)).xyz;
            vLnOrigin = finalWorld[3].xyz;               // the facade unit's own origin
          #endif`
        };
      }
      return {
        CUSTOM_FRAGMENT_DEFINITIONS: `#ifdef LINESTYLE
          uniform sampler2D lnFace0; uniform sampler2D lnFace1; uniform sampler2D lnFace2;
          uniform sampler2D lnFace3; uniform sampler2D lnFace4; uniform sampler2D lnFace5;
          varying vec3 vLnAxisA; varying vec3 vLnAxisB; varying vec3 vLnOrigin;

          // Six square views from the probe (+X -X +Y -Y +Z -Z). Each face has a
          // forward F and up U; right = cross(F, U). Matches the cameras in lines.js.
          vec2 lnFaceUV(vec3 d, vec3 F, vec3 U) {
            vec3 Rt = cross(F, U);
            float z = dot(d, F);
            return vec2(0.5 + 0.5 * dot(d, Rt) / z, 0.5 + 0.5 * dot(d, U) / z);
          }
          float lnCube(vec3 d) {
            vec3 a = abs(d);
            if (a.x >= a.y && a.x >= a.z) {
              if (d.x > 0.0) return textureLod(lnFace0, lnFaceUV(d, vec3(1,0,0), vec3(0,1,0)), 0.0).r;
              return textureLod(lnFace1, lnFaceUV(d, vec3(-1,0,0), vec3(0,1,0)), 0.0).r;
            }
            if (a.y >= a.z) {
              if (d.y > 0.0) return textureLod(lnFace2, lnFaceUV(d, vec3(0,1,0), vec3(0,0,-1)), 0.0).r;
              return textureLod(lnFace3, lnFaceUV(d, vec3(0,-1,0), vec3(0,0,1)), 0.0).r;
            }
            if (d.z > 0.0) return textureLod(lnFace4, lnFaceUV(d, vec3(0,0,1), vec3(0,1,0)), 0.0).r;
            return textureLod(lnFace5, lnFaceUV(d, vec3(0,0,-1), vec3(0,1,0)), 0.0).r;
          }

          // One family of parallel lines. x is in cell units (one line per unit),
          // fw = cells per pixel, halfW = half line width in pixels.
          float lnLine(float x, float fw, float halfW) {
            fw = max(fw, 1e-6);
            float d = abs(fract(x + 0.5) - 0.5) / fw;            // pixels to nearest line
            float hw = max(halfW, 0.5);
            float cov = (1.0 - smoothstep(hw - 0.5, hw + 0.5, d)) * clamp(halfW * 2.0, 0.0, 1.0);
            float avg = clamp(2.0 * halfW * fw, 0.0, 1.0);        // too dense to draw: average tone
            return mix(cov, avg, smoothstep(0.22, 0.45, fw));
          }
          // Lines locked to world coordinate x (metres), spaced base * 2^k so the
          // on-screen spacing stays near targetPx. Finer lines fade in and out
          // between levels, so zooming or foreshortening never pops.
          float lnHatchL(float x, float fwx, float base, float targetPx, float halfW) {
            float L = max(log2(max(targetPx * fwx / base, 1e-6)), 0.0);
            float k0 = floor(L); float f = L - k0;
            float sF = base * exp2(k0); float sC = sF * 2.0;
            float c = lnLine(x / sC, fwx / sC, halfW);
            float fi = lnLine(x / sF, fwx / sF, halfW) * (1.0 - f);
            return max(c, fi);
          }
          // Experiment A: crisp lines. Same world-locked spacing levels as above, but
          // never averaged into grey: each line stays a full-strength mark.
          float lnLineC(float x, float fw, float halfW) {
            fw = max(fw, 1e-6);
            float d = abs(fract(x + 0.5) - 0.5) / fw;
            return 1.0 - smoothstep(halfW - 0.5, halfW + 0.5, d);
          }
          float lnHatchC(float x, float fwx, float base, float targetPx, float halfW) {
            float L = max(log2(max(targetPx * fwx / base, 1e-6)), 0.0);
            float k0 = floor(L); float f = L - k0;
            float sF = base * exp2(k0); float sC = sF * 2.0;
            float c = lnLineC(x / sC, fwx / sC, halfW);
            float fi = lnLineC(x / sF, fwx / sF, halfW) * (1.0 - smoothstep(0.5, 1.0, f));
            return max(c, fi);
          }
          // Experiment B: glyphs. Each cell of the glass shows one mark picked by
          // the reflection tone at the cell's centre (one value per cell, like ASCII).
          // Marks are drawn in pixels so their line weight stays constant.
          float lnSeg(vec2 p, vec2 a, vec2 b) {
            vec2 pa = p - a, ba = b - a;
            float h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-6), 0.0, 1.0);
            return length(pa - ba * h);
          }
          // k: 0 blank · 1 dot · 2 dash · 3 slash · 4 plus · 5 cross · 6 asterisk
          //    7 hash · 8 boxed cross (tile)
          float lnGlyphInk(float k, vec2 g, vec2 s, float w) {
            if (k < 0.5) return 0.0;
            vec2 p = (g - 0.5) * s;                 // pixels from the cell centre
            vec2 e = 0.32 * s;                      // half size of the mark
            if (k < 1.5) { float rr = max(w * 1.3, 0.9); return 1.0 - smoothstep(rr - 0.5, rr + 0.5, length(p)); }
            float d = 1e5;
            vec2 h1 = vec2(-e.x, 0.0), h2 = vec2(e.x, 0.0), v1 = vec2(0.0, -e.y), v2 = vec2(0.0, e.y);
            if (k < 2.5) d = lnSeg(p, h1, h2);
            else if (k < 3.5) d = lnSeg(p, -e, e);
            else if (k < 4.5) d = min(lnSeg(p, h1, h2), lnSeg(p, v1, v2));
            else if (k < 5.5) d = min(lnSeg(p, -e, e), lnSeg(p, vec2(-e.x, e.y), vec2(e.x, -e.y)));
            else if (k < 6.5) d = min(min(lnSeg(p, -e, e), lnSeg(p, vec2(-e.x, e.y), vec2(e.x, -e.y))), lnSeg(p, h1, h2));
            else if (k < 7.5) {
              vec2 q = e * 0.45;
              d = min(min(lnSeg(p, vec2(-e.x, q.y), vec2(e.x, q.y)), lnSeg(p, vec2(-e.x, -q.y), vec2(e.x, -q.y))),
                      min(lnSeg(p, vec2(q.x, -e.y), vec2(q.x, e.y)), lnSeg(p, vec2(-q.x, -e.y), vec2(-q.x, e.y))));
            } else {
              d = min(min(lnSeg(p, vec2(-e.x, -e.y), vec2(e.x, -e.y)), lnSeg(p, vec2(-e.x, e.y), vec2(e.x, e.y))),
                      min(lnSeg(p, vec2(-e.x, -e.y), vec2(-e.x, e.y)), lnSeg(p, vec2(e.x, -e.y), vec2(e.x, e.y))));
              d = min(d, min(lnSeg(p, -e, e), lnSeg(p, vec2(-e.x, e.y), vec2(e.x, -e.y))));
            }
            return 1.0 - smoothstep(w - 0.5, w + 0.5, d);
          }
          // spread n tone steps over the 8 marks
          float lnGlyphIndex(float i, float n) { return clamp(floor(i * 8.0 / max(n, 1.0) + 0.5), 0.0, 8.0); }

          vec3 lnBoxDir(vec3 P, vec3 R) {
            vec3 Rs = R + sign(R + 1e-9) * 1e-5;
            vec3 t1 = (lnBoxMax - P) / Rs, t2 = (lnBoxMin - P) / Rs;
            vec3 tm = max(t1, t2);
            float t = max(min(min(tm.x, tm.y), tm.z), 0.0);
            return (P + R * t) - lnProbePos;
          }
        #endif`,
        CUSTOM_FRAGMENT_BEFORE_FRAGCOLOR: `#ifdef LINESTYLE
          {
            vec3 P = vPositionW;
            vec3 N = normalize(normalW);
            vec3 outc = vec3(1.0);

            if (lnKind > 9.5) {
              // ── Reflection probe pass: a simple toned city ──
              float t = lnTone * (0.62 + 0.38 * max(dot(N, lnSun), 0.0));
              if (lnKind < 10.5 && abs(N.y) < 0.5) {
                float fl = fract(P.y / 3.6);                         // floors
                vec3 tg = normalize(vec3(-N.z, 0.0, N.x) + 1e-6);
                float bay = fract(dot(P, tg) / 4.2);                 // window bays
                t *= (fl < 0.42) ? 0.5 : 1.0;
                t *= (bay < 0.14) ? 0.78 : 1.0;
              }
              outc = vec3(t);
            } else if (lnKind > 1.5) {
              outc = lnInk;
            } else if (lnKind > 0.5) {
              // ── Glass ──
              vec3 I = normalize(lnView);
              vec3 R = reflect(I, N);
              vec3 d = lnBoxDir(P, R);
              // debug 2: look THROUGH the glass instead (checks the lookup lines up)
              if (lnOpt.w > 1.5) d = lnBoxDir(P, I);
              d = vec3(d.x * lnOpt.y, d.y, d.z * lnOpt.z);
              float r = lnCube(d);
              float cosT = abs(dot(I, N));
              float F = pow(1.0 - cosT, 2.0);
              float dark = clamp((1.0 - r) * lnHatch.y * (0.45 + 0.55 * F), 0.0, 1.0);

              // the face frame: u = metres along the face, v = height
              vec3 Nh = normalize(vec3(N.x, 0.0, N.z) + 1e-6);
              vec3 aA = normalize(vec3(vLnAxisA.x, 0.0, vLnAxisA.z) + 1e-6);
              vec3 aB = normalize(vec3(vLnAxisB.x, 0.0, vLnAxisB.z) + 1e-6);
              vec3 ax = abs(dot(aA, Nh)) < abs(dot(aB, Nh)) ? aA : aB;
              float u = dot(P, ax), v = P.y;
              float fwv = fwidth(v);
              float base = 3.07 / 16.0;
              float tp = lnHatch.x, hw = lnHatch.z;
              // contrast: pull mid-grey ground towards light, keep buildings and roads dark
              float tone = smoothstep(0.08, 0.65, dark);
              float d1 = (u + v) * 0.70711, d2 = (u - v) * 0.70711;
              float fw1 = fwidth(d1), fw2 = fwidth(d2);
              // horizontal lines first: they run across all the panes of a face, so a
              // reflected building shows as a patch of lines cut by the scallops
              float ink = 0.0;
              if (lnStyle.x < 0.5) {
                // ── Tone (v1): line width follows the tone, dense lines average to grey ──
                ink = lnHatchL(v, fwv, base, tp, hw * smoothstep(0.02, 0.4, tone) * 1.5);
                ink = max(ink, lnHatchL(d1, fw1, base, tp * 1.15, hw * smoothstep(0.4, 0.75, tone) * 1.3));
                ink = max(ink, lnHatchL(d2, fw2, base, tp * 1.15, hw * smoothstep(0.7, 1.0, tone) * 1.2));
              } else if (lnStyle.x < 1.5) {
                // ── Hatch (experiment A): tone is stepped into a few levels and each
                // level ADDS a family of lines of one fixed weight, like a pen drawing:
                //   1 sparse horizontals · 2 all horizontals · 3 + diagonals
                //   4 + cross-diagonals · 5 + extra horizontals in between
                float lv = floor(tone * lnStyle.y + 0.5);
                float w = max(hw, 0.5);
                float spread = 1.6;                          // wider than v1 so lines read as lines
                float t1 = tp * spread;
                if (lv >= 1.0) ink = max(ink, lnHatchC(v, fwv, base, t1 * 2.0, w));
                if (lv >= 2.0) ink = max(ink, lnHatchC(v, fwv, base, t1, w));
                if (lv >= 3.0) ink = max(ink, lnHatchC(d1, fw1, base, t1 * 1.2, w));
                if (lv >= 4.0) ink = max(ink, lnHatchC(d2, fw2, base, t1 * 1.2, w));
                if (lv >= 5.0) ink = max(ink, lnHatchC(v, fwv, base, t1 * 0.5, w));
              } else {
                // ── Glyphs (experiment B): cells fixed to each facade unit ──
                // Columns divide the 3.07 m unit (7 ≈ one per pane), rows divide the
                // 3.5 m floor. One reflection value per cell picks one mark.
                float w = max(hw, 0.5);
                float uL = dot(P - vLnOrigin, ax), vL = P.y - vLnOrigin.y;
                float cw = 3.07 / lnGlyph.x, ch = 3.5 / lnGlyph.y;
                vec2 gq = vec2(uL / cw + lnGlyph.z, vL / ch);
                vec2 cell = floor(gq), g = gq - cell;
                vec2 sc = vec2(1.0 / max(fwidth(gq.x), 1e-5), 1.0 / max(fwidth(gq.y), 1e-5));   // px per cell
                vec3 Pc = P + ax * ((cell.x + 0.5 - lnGlyph.z) * cw - uL) + vec3(0.0, (cell.y + 0.5) * ch - vL, 0.0);
                vec3 dcd = lnBoxDir(Pc, R);
                float rc = lnCube(vec3(dcd.x * lnOpt.y, dcd.y, dcd.z * lnOpt.z));
                float tc = smoothstep(0.08, 0.65, clamp((1.0 - rc) * lnHatch.y * (0.45 + 0.55 * F), 0.0, 1.0));
                float n = lnStyle.z;
                float tf = tc * n, i0 = floor(tf), fr = tf - i0;
                float mw = lnGlyph.w > 0.001 ? smoothstep(0.5 - lnGlyph.w * 0.5, 0.5 + lnGlyph.w * 0.5, fr) : step(0.5, fr);
                float ga = lnGlyphInk(lnGlyphIndex(i0, n), g, sc, w);
                float gb = lnGlyphInk(lnGlyphIndex(min(i0 + 1.0, n), n), g, sc, w);
                ink = mix(ga, gb, mw);
                // cells too small to read (zoomed far out): fall back to an even tone
                ink = mix(ink, tc * 0.55, smoothstep(7.0, 4.0, min(sc.x, sc.y)));
                // debug 3: show the cell grid
                if (lnOpt.w > 2.5) ink = mod(cell.x + cell.y, 2.0) * 0.35 + (1.0 - smoothstep(0.5, 1.5, min(min(g.x, 1.0 - g.x) * sc.x, min(g.y, 1.0 - g.y) * sc.y)));
              }

              // outlines of what is reflected (edges inside a pane, not between panes)
              float flatN = 1.0 - smoothstep(0.01, 0.06, length(fwidth(N)));
              float er = smoothstep(0.05, 0.18, fwidth(r)) * flatN * lnOpt.x;
              ink = max(ink, er);

              outc = (lnOpt.w > 0.5 && lnOpt.w < 2.5) ? vec3(r) : mix(vec3(1.0), lnInk, clamp(ink, 0.0, 1.0));
            }
            color = vec4(outc, 1.0);
          }
        #endif`
      };
    }
  }

  function lineMat(name, kind, tone) {
    const m = new BABYLON.StandardMaterial(name, scene);
    m.disableLighting = true;
    m.backFaceCulling = true;
    m.transparencyMode = BABYLON.Material.MATERIAL_OPAQUE;
    m.lnPlugin = new LinePlugin(m, kind, tone);
    return m;
  }

  // ── Load the model (same manifest as the main app) ────────────────────────
  status("Loading model…");
  const manifest = await (await fetch("models/manifest.json", { cache: "no-store" })).json();
  const ver = manifest.version;
  const meshes = [];
  for (const part of manifest.parts) {
    status(`Loading ${part.replace(/_/g, " ")}…`);
    const info = await (await fetch(`models/${part}.json?v=${ver}`)).json();
    const res = await BABYLON.SceneLoader.ImportMeshAsync("", "models/", `${info.glb}?v=${ver}`, scene, null, ".glb");
    const buf = info.bin ? new Float32Array(await (await fetch(`models/${info.bin}?v=${ver}`)).arrayBuffer()) : null;
    for (const m of res.meshes) {
      if (!m.getTotalVertices || m.getTotalVertices() === 0) continue;
      if (m.name.startsWith("I|") && buf) {
        const def = info.defs[m.name.split("|")[1]];
        if (!def) continue;
        m.thinInstanceSetBuffer("matrix", buf.subarray(def.start * 16, (def.start + def.count) * 16), 16, true);
        m.thinInstanceRefreshBoundingInfo(false);
      }
      m._part = part;
      m._mat = m.material ? m.material.name : "";
      meshes.push(m);
    }
  }
  const oldMats = new Set(meshes.map((m) => m.material).filter(Boolean));
  for (const m of meshes) { m.isPickable = false; m.freezeWorldMatrix(); m.doNotSyncBoundingInfo = true; }

  // ── Assign the drawing materials ──────────────────────────────────────────
  const M = {
    paper: lineMat("ln_paper", 0), glass: lineMat("ln_glass", 1), ink: lineMat("ln_ink", 2)
  };
  // Lines in the drawing: floor lines (X mullion), vertical mullions at the
  // ridges and joints (Z mullions), columns, trellis, railings. The deep
  // horizontal fins (Y mullions) and the LED strips stay paper for now.
  const isInk = (m) => /X mullion|Z mullions|columns/i.test(m.name) || m._part === "facade_railings" ||
    ["aluminum_dark", "walnut_black"].includes(m._mat);
  for (const m of meshes) {
    m.material = m._mat === "glass_green" ? M.glass : isInk(m) ? M.ink : M.paper;
  }
  oldMats.forEach((mt) => mt.dispose(true, true));

  // ── Bounds ────────────────────────────────────────────────────────────────
  function boundsOf(list) {
    let min = new BABYLON.Vector3(Infinity, Infinity, Infinity), max = min.scale(-1);
    for (const m of list) {
      const bb = m.getBoundingInfo().boundingBox;
      min = BABYLON.Vector3.Minimize(min, bb.minimumWorld); max = BABYLON.Vector3.Maximize(max, bb.maximumWorld);
    }
    return { min, max, center: min.add(max).scale(0.5), size: max.subtract(min) };
  }
  const towers = meshes.filter((m) => m._part === "facade_units");
  const bldg = boundsOf(towers.length ? towers : meshes);
  const siteMeshes = meshes.filter((m) => m._part === "site");
  const ground = boundsOf(siteMeshes.length ? siteMeshes : meshes);

  // ── Reflection probe: the city WITHOUT the towers, toned for hatching ─────
  // The scene doesn't move, so this renders once; turning the camera only
  // changes where each pane looks into it.
  status("Capturing reflections…");
  const probePos = new BABYLON.Vector3(bldg.center.x, bldg.min.y + bldg.size.y * 0.35, bldg.center.z);
  const FACES = [   // forward, up — must match lnCube() in the shader
    [[1, 0, 0], [0, 1, 0]], [[-1, 0, 0], [0, 1, 0]], [[0, 1, 0], [0, 0, -1]],
    [[0, -1, 0], [0, 0, 1]], [[0, 0, 1], [0, 1, 0]], [[0, 0, -1], [0, 1, 0]]
  ];
  // One camera per face. Each renders the city into its own texture once,
  // with the towers switched off and the "probe" materials swapped in.
  const proj = BABYLON.Matrix.PerspectiveFovRH(Math.PI / 2, 1, 0.5, 4000);
  const faceRTs = FACES.map(([f, u], i) => {
    const c = new BABYLON.UniversalCamera("probeCam" + i, probePos.clone(), scene);
    c.upVector = new BABYLON.Vector3(...u);
    c.setTarget(probePos.add(new BABYLON.Vector3(...f)));
    c.minZ = 0.5; c.maxZ = 4000;
    c.freezeProjectionMatrix(proj);
    const rt = new BABYLON.RenderTargetTexture("probeFace" + i, 1024, scene, false);
    rt.wrapU = rt.wrapV = BABYLON.Texture.CLAMP_ADDRESSMODE;
    rt._cam = c;
    return rt;
  });
  const P = {
    building: lineMat("pr_building", 10, 0.86),
    road: lineMat("pr_road", 11, 0.32), lots: lineMat("pr_lots", 11, 0.72), sidewalk: lineMat("pr_sidewalk", 11, 0.82),
    park: lineMat("pr_park", 11, 0.5), water: lineMat("pr_water", 11, 0.22), dark: lineMat("pr_dark", 11, 0.3),
    grass: lineMat("pr_grass", 11, 0.55), light: lineMat("pr_light", 11, 0.8), mid: lineMat("pr_mid", 11, 0.62)
  };
  const ownTower = (m) => ["facade_units", "facade_overhangs", "facade_railings"].includes(m._part) ||
    m._mat === "paint_offwhite" || /Site Plan::Building/.test(m.name);
  const probeMat = (m) => {
    const n = m.name;
    if (/context::(buildings|temple)/.test(n)) return P.building;
    if (/context::road/.test(n)) return P.road;
    if (/context::lots/.test(n)) return P.lots;
    if (/context::sidewalks/.test(n)) return P.sidewalk;
    if (/context::park/.test(n)) return P.park;
    if (/context::water/.test(n)) return P.water;
    if (/context::/.test(n)) return P.dark;
    if (m._mat === "grass") return P.grass;
    if (["concrete", "gravel_pea"].includes(m._mat)) return P.light;
    if (["aluminum_dark", "walnut_black", "tezontle_black"].includes(m._mat)) return P.dark;
    return P.mid;
  };
  async function captureProbe() {
    const saved = meshes.map((m) => [m, m.material]);
    for (const m of meshes) { if (ownTower(m)) m.setEnabled(false); else m.material = probeMat(m); }
    const prevCam = scene.activeCamera;
    for (const rt of faceRTs) {
      rt._cam.outputRenderTarget = rt;
      scene.activeCamera = rt._cam;
      await scene.whenReadyAsync();
      for (let k = 0; k < 2; k++) scene.render();
      rt._cam.outputRenderTarget = null;
    }
    for (const [m, mat] of saved) { m.material = mat; m.setEnabled(true); }
    scene.activeCamera = prevCam;
  }
  const probe = { position: probePos, faces: faceRTs };
  G.faces = faceRTs;
  G.probePos.copyFrom(probe.position);
  const R = 420;
  G.boxMin.set(probe.position.x - R, ground.min.y - 0.3, probe.position.z - R);
  G.boxMax.set(probe.position.x + R, 420, probe.position.z + R);

  // ── Camera: orthographic SE axon, true isometric angle, slow turntable ────
  const cam = new BABYLON.ArcRotateCamera("cam", 0, 1, 3000, bldg.center.clone(), scene);
  cam.mode = BABYLON.Camera.ORTHOGRAPHIC_CAMERA;
  cam.minZ = 1; cam.maxZ = 9000;
  cam.attachControl(canvas, true);
  cam.inertia = 0.85; cam.panningInertia = 0.85;
  cam.wheelPrecision = 1e9;                          // wheel zooms the view size instead (below)
  let orthoHalf = bldg.size.length() * 0.42;
  function resetView() {
    cam.target = bldg.center.clone();
    cam.lowerBetaLimit = 0.01; cam.upperBetaLimit = Math.PI - 0.01;
    cam.setPosition(bldg.center.add(new BABYLON.Vector3(1, 1, 1).normalize().scale(3000)));
    cam.lowerBetaLimit = cam.upperBetaLimit = cam.beta;   // keep the axon angle
    cam.lowerRadiusLimit = cam.upperRadiusLimit = 3000;
    orthoHalf = bldg.size.length() * 0.42;
  }
  resetView();
  scene.activeCamera = cam;
  await captureProbe();
  canvas.addEventListener("wheel", (e) => {
    orthoHalf = Math.min(1500, Math.max(5, orthoHalf * Math.exp(e.deltaY * 0.0012)));
    e.preventDefault();
  }, { passive: false });

  let playing = true, secPerTurn = 90, lastT = performance.now();
  scene.onBeforeRenderObservable.add(() => {
    const now = performance.now(), dt = Math.min(0.1, (now - lastT) / 1000); lastT = now;
    if (playing) cam.alpha += (2 * Math.PI / secPerTurn) * dt;
    const a = engine.getAspectRatio(cam);
    cam.orthoTop = orthoHalf; cam.orthoBottom = -orthoHalf; cam.orthoLeft = -orthoHalf * a; cam.orthoRight = orthoHalf * a;
    cam.panningSensibility = 1400 / orthoHalf;
    cam.target.subtractToRef(cam.position, G.view); G.view.normalize();
  });

  // ── Outlines: edge detection on depth + normals ───────────────────────────
  const gbr = scene.enableGeometryBufferRenderer();
  const T = BABYLON.GeometryBufferRenderer;
  const depthTex = () => gbr.getGBuffer().textures[gbr.getTextureIndex(T.DEPTH_TEXTURE_TYPE)];
  const normalTex = () => gbr.getGBuffer().textures[gbr.getTextureIndex(T.NORMAL_TEXTURE_TYPE)];
  const E = { width: 1, depthTh: 0.6, normalCos: Math.cos(BABYLON.Tools.ToRadians(75)) };

  BABYLON.Effect.ShadersStore["lnEdgesFragmentShader"] = `
    precision highp float;
    varying vec2 vUV;
    uniform sampler2D textureSampler; uniform sampler2D lnDepth; uniform sampler2D lnNormal;
    uniform vec2 lnTexel; uniform vec4 lnEdge; uniform vec3 lnInk;
    float dep(vec2 uv) { return texture2D(lnDepth, uv).r; }
    vec4 nrm(vec2 uv) {
      vec3 n = texture2D(lnNormal, uv).xyz;
      if (lnEdge.w > 0.5) n = n * 2.0 - 1.0;
      float l = length(n);
      return vec4(n / max(l, 1e-6), step(0.5, l));
    }
    void main() {
      vec3 c = texture2D(textureSampler, vUV).rgb;
      vec2 o = lnTexel * lnEdge.x;
      float dc = dep(vUV);
      float dl = dep(vUV - vec2(o.x, 0.0)), dr = dep(vUV + vec2(o.x, 0.0));
      float dd = dep(vUV - vec2(0.0, o.y)), du = dep(vUV + vec2(0.0, o.y));
      // second difference: zero on any flat surface, however steeply it is seen
      float lap = max(abs(dl + dr - 2.0 * dc), abs(du + dd - 2.0 * dc));
      float e = smoothstep(lnEdge.y, lnEdge.y * 2.0, lap);
      vec4 nc = nrm(vUV);
      vec4 n1 = nrm(vUV - vec2(o.x, 0.0)), n2 = nrm(vUV + vec2(o.x, 0.0));
      vec4 n3 = nrm(vUV - vec2(0.0, o.y)), n4 = nrm(vUV + vec2(0.0, o.y));
      float m = min(min(dot(nc.xyz, n1.xyz), dot(nc.xyz, n2.xyz)), min(dot(nc.xyz, n3.xyz), dot(nc.xyz, n4.xyz)));
      float valid = nc.w * n1.w * n2.w * n3.w * n4.w;
      e = max(e, valid * (1.0 - smoothstep(lnEdge.z - 0.06, lnEdge.z + 0.06, m)));
      gl_FragColor = vec4(mix(c, lnInk, e), 1.0);
    }`;
  const edges = new BABYLON.PostProcess("lnEdges", "lnEdges", ["lnTexel", "lnEdge", "lnInk"], ["lnDepth", "lnNormal"],
    1.0, cam, BABYLON.Texture.BILINEAR_SAMPLINGMODE, engine);
  edges.samples = 4;                                  // MSAA for the drawing itself
  edges.onApply = (eff) => {
    eff.setFloat2("lnTexel", 1 / edges.width, 1 / edges.height);
    eff.setFloat4("lnEdge", E.width * pxScale(), E.depthTh, E.normalCos, gbr.normalsAreUnsigned ? 1 : 0);
    eff.setFloat3("lnInk", INK[0], INK[1], INK[2]);
    eff.setTexture("lnDepth", depthTex());
    eff.setTexture("lnNormal", normalTex());
  };

  // ── UI ────────────────────────────────────────────────────────────────────
  const bindRange = (id, fmt, set) => {
    const el = $(id), out = $(id + "Val");
    const upd = () => { set(+el.value); if (out) out.textContent = fmt(+el.value); };
    el.addEventListener("input", upd); upd();
  };
  bindRange("speed", (v) => v + " s", (v) => { secPerTurn = v; });
  bindRange("strength", (v) => v.toFixed(2), (v) => { G.strength = v; });
  bindRange("spacing", (v) => v.toFixed(1), (v) => { G.spacing = v; });
  bindRange("weight", (v) => v.toFixed(2), (v) => { G.weight = v; });
  bindRange("redge", (v) => v.toFixed(2), (v) => { G.redge = v; });
  bindRange("edge", (v) => v.toFixed(2), (v) => { E.width = v; });
  $("debug").addEventListener("change", (e) => { G.debug = +e.target.value; });
  const STYLE_NAMES = ["tone-v1", "hatchA", "glyphsB"];
  const styleName = () => STYLE_NAMES[G.style] || "style" + G.style;
  $("style").addEventListener("change", (e) => { G.style = +e.target.value; });
  bindRange("levels", (v) => v.toFixed(0), (v) => { G.levels = v; });
  bindRange("glyphSteps", (v) => v.toFixed(0), (v) => { G.glyphSteps = v; });
  bindRange("glyphCols", (v) => v.toFixed(0), (v) => { G.glyphCols = v; });
  bindRange("glyphRows", (v) => v.toFixed(0), (v) => { G.glyphRows = v; });
  bindRange("glyphOffset", (v) => v.toFixed(2), (v) => { G.glyphOffset = v; });
  bindRange("glyphBlend", (v) => v.toFixed(2), (v) => { G.glyphBlend = v; });

  // Saved view: the camera angle, zoom and centre, so before/after clips match.
  const VIEW_KEY = "plundertectonics_lines_view";
  $("saveView").addEventListener("click", () => {
    const v = { alpha: cam.alpha, orthoHalf, target: cam.target.asArray() };
    try { localStorage.setItem(VIEW_KEY, JSON.stringify(v)); $("saveView").textContent = "Saved ✓"; } catch (e) { $("saveView").textContent = "Can't save"; }
    setTimeout(() => { $("saveView").textContent = "Save view"; }, 1200);
  });
  $("goView").addEventListener("click", () => {
    let v = null;
    try { v = JSON.parse(localStorage.getItem(VIEW_KEY) || "null"); } catch (e) {}
    if (!v) { $("goView").textContent = "None saved"; setTimeout(() => { $("goView").textContent = "Go to saved"; }, 1200); return; }
    cam.target = BABYLON.Vector3.FromArray(v.target); cam.alpha = v.alpha; orthoHalf = v.orthoHalf;
  });
  $("flipZ").addEventListener("change", (e) => { G.flipZ = e.target.checked ? -1 : 1; });
  $("flipX").addEventListener("change", (e) => { G.flipX = e.target.checked ? -1 : 1; });
  $("quality").addEventListener("change", (e) => { quality = +e.target.value; applyQuality(); });
  $("playBtn").addEventListener("click", () => {
    playing = !playing; $("playBtn").textContent = playing ? "Pause" : "Play"; $("playBtn").classList.toggle("on", playing);
  });
  $("resetBtn").addEventListener("click", resetView);
  $("hideBtn").addEventListener("click", () => {
    $("panel").classList.toggle("hidden"); $("hideBtn").textContent = $("panel").classList.contains("hidden") ? "+" : "–";
  });

  // Recording: the canvas as a video, at the current render size
  // (choose 2× quality first for a sharper file).
  let recorder = null;
  $("recBtn").addEventListener("click", () => {
    if (recorder) { recorder.stop(); return; }
    const lenSel = $("recLen").value;
    const secs = lenSel === "full" ? secPerTurn : +lenSel;
    const types = ["video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm"];
    const mimeType = types.find((t) => MediaRecorder.isTypeSupported(t)) || "";
    const stream = canvas.captureStream(60);
    recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 40e6 });
    const chunks = [];
    recorder.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    recorder.onstop = () => {
      const blob = new Blob(chunks, { type: "video/webm" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `plundertectonics_lines_${styleName()}_sp${G.spacing}_st${G.strength}_w${G.weight}_${canvas.width}x${canvas.height}_${Date.now()}.webm`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
      recorder = null; $("recBtn").textContent = "Record"; $("recBtn").classList.remove("on");
    };
    if (!playing) $("playBtn").click();
    recorder.start(250);
    $("recBtn").textContent = "Stop"; $("recBtn").classList.add("on");
    setTimeout(() => { if (recorder) recorder.stop(); }, secs * 1000);
  });

  window.lines = { scene, engine, cam, gbr, probe, G, E, meshes, getZoom: () => orthoHalf, setZoom: (z) => { orthoHalf = z; } };   // for debugging

  status("Compiling shaders…");
  scene.executeWhenReady(() => {
    setInterval(() => {
      status(`${engine.getFps().toFixed(0)} fps · ${canvas.width}×${canvas.height} px\n` +
             `Drag to turn · right-drag to pan · scroll to zoom`);
    }, 500);
  });
  engine.runRenderLoop(() => scene.render());
  window.addEventListener("resize", () => engine.resize());
})().catch((e) => {
  console.error(e);
  document.getElementById("status").textContent = "Error: " + e.message + " (see browser console)";
});
