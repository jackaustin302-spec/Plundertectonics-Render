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
  let pxOverride = null;                                  // set while rendering offline
  const pxScale = () => pxOverride !== null ? pxOverride : quality * dpr;   // device pixels per CSS pixel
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
    // experiment C: colour 0 off (v1) · 1 greens only · 2 full (greens + natural + warm accents)
    colour: 0, tint: 0.5, accents: 0.5, natural: 0.35, glassGreen: 0, sat: 1, structure: 0,
    palTex: null,
    faces: null,
    // step 2: detail levels. unitPx = how many line-pixels one 3.07 m facade unit is
    // wide on screen (one value for the whole frame, so every unit is at the same level)
    lod: 0, unitPx: 50, lodClose: 50, lodFar: 14,
    floorLines: 0.45, joints: 0.6, creases: 0.35, streaks: 1.2,
    // step 4: night. Everything below is set by js/night.js, which loads only when
    // night is switched on; with nightOn false the shaders compile exactly as before.
    nightOn: false, nightGlobal: 0,
    nt: { prog: 0, S: 0, tau: 1.4, led: 1, interior: 0, idle: 0.06, ghost: 0.6, sigma: -1,
          tStars: 0, tRadar: 0, tPing: 0, tSlice: 0, theta0: 0, omega: 0.85, starSpread: 6,
          paper: [0.03, 0.035, 0.05], ink: [0.34, 0.32, 0.29] },
    center: [0, 0, 0, 1]
  };
  const EXT = [];                                       // extensions (night.js) hook in here
  let INK = [0.07, 0.08, 0.075];
  const INK_BLACK = [0.07, 0.08, 0.075], INK_GREEN = [0x1f / 255, 0x3a / 255, 0x2e / 255];

  G.blank = BABYLON.RawTexture.CreateRGBATexture(new Uint8Array([255, 255, 255, 255]), 1, 1, scene);

  // ── Experiment C palette, taken from Axon Mapping V1 ──────────────────────
  // columns: glass tint · light · middle · dark · accent · natural light · natural middle · natural dark
  // Columns 0-3 are "glass" colours (shifted by the Glass green slider, as in Axon
  // Mapping); 4-7 and the accent row keep their natural colour.
  const PALETTE = [
    /* 0 ground   */ ["#b2edcf", "#79bb94", "#4a8463", "#2e6446", "#b39a66", "#bdb6a8", "#6f6458", "#4a4038"],
    /* 1 veg      */ ["#a9e3c6", "#9ebe5a", "#47805f", "#2f6b4c", "#dcbc52", "#8dbd55", "#5c9a45", "#3f7a3c"],
    /* 2 water    */ ["#b4e3cb", "#86b2d6", "#4f86b5", "#3d6fa0", "#3f8a7d", "#9fbde0", "#3f8a7d", "#2a6a50"],
    /* 3 city     */ ["#93d3b0", "#8fdab4", "#5e9a78", "#24503a", "#c47a45", "#7d9dc0", "#8f887d", "#45403a"],
    /* 4 road     */ ["#b4e3cb", "#74c49e", "#4a8566", "#1b3326", "#a5532e", "#8f8579", "#5f554c", "#4c433a"],
    /* 5 trellis  */ ["#b4e3cb", "#7c8792", "#46535f", "#26303a", "#c8471f", "#5a6672", "#2e3944", "#222b33"],
    /* 6 sky      */ ["#c6d7ea", "#a9e3c6", "#74c49e", "#5fb28c", "#8a7ea6", "#9fbde0", "#739dd5", "#5b87c7"],
    /* 7 accents  */ ["#c99a35", "#dcbc52", "#d77a34", "#a5532e", "#b86f5c", "#e3b08a", "#8a7ea6", "#8d8a3a"]
  ];
  const hexRgb = (h) => [1, 3, 5].map((i) => parseInt(h.substr(i, 2), 16));
  // Glass green: + leans glass colours toward leaf green, − toward teal (Axon Mapping's greenHex)
  function greenRgb([R, Gc, B], k) {
    if (!k) return [R, Gc, B];
    let [r, g, b] = [R, Gc, B].map((v) => v / 255);
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), L = (mx + mn) / 2, d = mx - mn;
    let h = 0, s = 0;
    if (d > 1e-6) { s = d / (1 - Math.abs(2 * L - 1)); h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; h *= 60; if (h < 0) h += 360; }
    if (h > 60 && h < 220) h = h - 22 * k;
    s = Math.min(1, s * (1 + 0.35 * k)); const L2 = Math.min(0.95, Math.max(0.05, L * (1 + 0.06 * k)));
    const C = (1 - Math.abs(2 * L2 - 1)) * s, X = C * (1 - Math.abs((h / 60) % 2 - 1)), m = L2 - C / 2;
    const [r1, g1, b1] = h < 60 ? [C, X, 0] : h < 120 ? [X, C, 0] : h < 180 ? [0, C, X] : h < 240 ? [0, X, C] : h < 300 ? [X, 0, C] : [C, 0, X];
    return [(r1 + m) * 255, (g1 + m) * 255, (b1 + m) * 255];
  }
  const satRgb = ([r, g, b], s) => { const y = 0.299 * r + 0.587 * g + 0.114 * b; return [y + (r - y) * s, y + (g - y) * s, y + (b - y) * s]; };
  const palData = new Uint8Array(8 * 8 * 4);
  function buildPalette() {
    for (let row = 0; row < 8; row++) for (let col = 0; col < 8; col++) {
      let c = hexRgb(PALETTE[row][col]);
      if (row < 7 && col < 4) c = greenRgb(c, G.glassGreen);
      c = satRgb(c, G.sat);
      const i = (row * 8 + col) * 4;
      palData[i] = Math.max(0, Math.min(255, Math.round(c[0]))); palData[i + 1] = Math.max(0, Math.min(255, Math.round(c[1])));
      palData[i + 2] = Math.max(0, Math.min(255, Math.round(c[2]))); palData[i + 3] = 255;
    }
    if (G.palTex) G.palTex.update(palData);
  }
  buildPalette();
  G.palTex = BABYLON.RawTexture.CreateRGBATexture(palData, 8, 8, scene, false, false, BABYLON.Texture.NEAREST_SAMPLINGMODE);
  G.palTex.wrapU = G.palTex.wrapV = BABYLON.Texture.CLAMP_ADDRESSMODE;

  // ── Material plugin: replaces the shading of a StandardMaterial ───────────
  // kind: 0 paper · 1 glass · 2 ink · 10 probe building · 11 probe flat tone
  class LinePlugin extends BABYLON.MaterialPluginBase {
    constructor(material, kind, tone, cat, unitH) {
      super(material, "LineStyle", 200, { LINESTYLE: false, LNNIGHT: false });
      this.kind = kind; this.tone = tone === undefined ? 1 : tone;
      this.cat = cat || 0;          // what this surface is, for the reflection capture (colour)
      this.unitH = unitH || 0;      // glass of a facade unit: its floor height (3.5 or 4.0 m)
      this._enable(true);
    }
    prepareDefines(defines) { defines.LINESTYLE = true; defines.LNNIGHT = !!G.nightOn && this.kind < 9.5; }
    isCompatible(lang) { return lang === BABYLON.ShaderLanguage.GLSL; }
    getClassName() { return "LinePlugin"; }
    getSamplers(samplers) { for (let i = 0; i < 6; i++) samplers.push("lnFace" + i); samplers.push("lnPal"); }
    getUniforms() {
      return {
        ubo: [
          { name: "lnKind", size: 1, type: "float" }, { name: "lnTone", size: 1, type: "float" },
          { name: "lnView", size: 3, type: "vec3" }, { name: "lnProbePos", size: 3, type: "vec3" },
          { name: "lnBoxMin", size: 3, type: "vec3" }, { name: "lnBoxMax", size: 3, type: "vec3" },
          { name: "lnSun", size: 3, type: "vec3" }, { name: "lnHatch", size: 4, type: "vec4" },
          { name: "lnOpt", size: 4, type: "vec4" }, { name: "lnInk", size: 3, type: "vec3" },
          { name: "lnStyle", size: 4, type: "vec4" }, { name: "lnGlyph", size: 4, type: "vec4" },
          { name: "lnColor", size: 4, type: "vec4" },
          { name: "lnLod", size: 4, type: "vec4" }, { name: "lnLod2", size: 4, type: "vec4" },
          { name: "lnUnit", size: 4, type: "vec4" },
          { name: "lnNight", size: 4, type: "vec4" }, { name: "lnNight2", size: 4, type: "vec4" },
          { name: "lnSeq", size: 4, type: "vec4" }, { name: "lnSeq2", size: 4, type: "vec4" },
          { name: "lnCenter", size: 4, type: "vec4" }, { name: "lnNP", size: 3, type: "vec3" }, { name: "lnNI", size: 3, type: "vec3" }
        ],
        fragment: `#ifdef LINESTYLE
          uniform float lnKind; uniform float lnTone; uniform vec3 lnView; uniform vec3 lnProbePos;
          uniform vec3 lnBoxMin; uniform vec3 lnBoxMax; uniform vec3 lnSun; uniform vec4 lnHatch;
          uniform vec4 lnOpt; uniform vec3 lnInk; uniform vec4 lnStyle; uniform vec4 lnGlyph; uniform vec4 lnColor;
          uniform vec4 lnLod; uniform vec4 lnLod2; uniform vec4 lnUnit;
          uniform vec4 lnNight; uniform vec4 lnNight2; uniform vec4 lnSeq; uniform vec4 lnSeq2;
          uniform vec4 lnCenter; uniform vec3 lnNP; uniform vec3 lnNI;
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
      ubo.updateFloat4("lnStyle", G.style, G.levels, G.glyphSteps, this.cat);
      // x: glyph columns per facade unit · y: rows per floor · z: column offset · w: blend
      ubo.updateFloat4("lnGlyph", G.glyphCols, G.glyphRows, G.glyphOffset, G.glyphBlend);
      // x: colour mode · y: glass tint strength · z: warm accents · w: share of natural colours
      ubo.updateFloat4("lnColor", G.colour, G.tint, G.accents, G.natural);
      // step 2 — x: detail levels on · y: px per facade unit · z: close↔mid at · w: mid↔far at
      ubo.updateFloat4("lnLod", G.lod, G.unitPx, G.lodClose, G.lodFar);
      // x: floor lines · y: unit joints · z: ridge creases · w: far streak density
      ubo.updateFloat4("lnLod2", G.floorLines, G.joints, G.creases, G.streaks);
      // x: is a facade-unit pane · y: floor height used by the cell grid (3.5 = as before
      // unless detail levels are on) · z: unit width
      const isU = this.unitH > 0 ? 1 : 0;
      ubo.updateFloat4("lnUnit", isU, (isU && G.lod) ? this.unitH : 3.5, 3.07, this.unitH || 3.5);
      // step 4, night (only read by shaders compiled with LNNIGHT)
      const n = G.nt;
      // x: sunset progress · y: sequence time (s) · z: afterglow (s) · w: LED brightness
      ubo.updateFloat4("lnNight", n.prog, n.S, n.tau, n.led);
      // x: interior lights lit share · y: idle glow · z: refraction ghosts · w: radar direction
      ubo.updateFloat4("lnNight2", n.interior, n.idle, n.ghost, n.sigma);
      ubo.updateFloat4("lnSeq", n.tStars, n.tRadar, n.tPing, n.tSlice);
      ubo.updateFloat4("lnSeq2", n.theta0, n.omega, n.starSpread, 0);
      ubo.updateFloat4("lnCenter", G.center[0], G.center[1], G.center[2], G.center[3]);
      ubo.updateFloat3("lnNP", n.paper[0], n.paper[1], n.paper[2]);
      ubo.updateFloat3("lnNI", n.ink[0], n.ink[1], n.ink[2]);
      ubo.setTexture("lnPal", G.palTex || G.blank);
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
          // r = tone · g = what it is (category) · b = variation per object
          vec4 lnCubeC(vec3 d) {
            vec3 a = abs(d);
            if (a.x >= a.y && a.x >= a.z) {
              if (d.x > 0.0) return textureLod(lnFace0, lnFaceUV(d, vec3(1,0,0), vec3(0,1,0)), 0.0);
              return textureLod(lnFace1, lnFaceUV(d, vec3(-1,0,0), vec3(0,1,0)), 0.0);
            }
            if (a.y >= a.z) {
              if (d.y > 0.0) return textureLod(lnFace2, lnFaceUV(d, vec3(0,1,0), vec3(0,0,-1)), 0.0);
              return textureLod(lnFace3, lnFaceUV(d, vec3(0,-1,0), vec3(0,0,1)), 0.0);
            }
            if (d.z > 0.0) return textureLod(lnFace4, lnFaceUV(d, vec3(0,0,1), vec3(0,1,0)), 0.0);
            return textureLod(lnFace5, lnFaceUV(d, vec3(0,0,-1), vec3(0,1,0)), 0.0);
          }
          float lnCube(vec3 d) { return lnCubeC(d).r; }

          // ── Experiment C: colour ──
          // Palette (8 x 8): rows = what is reflected (0 ground, 1 vegetation,
          // 2 water, 3 city buildings, 4 roads, 5 trellis/dark, 6 sky, 7 warm accents);
          // columns = 0 glass tint, 1 light, 2 middle, 3 dark, 4 accent,
          // 5-7 the light/middle/dark NATURAL colours (Axon Mapping's reflected image).
          uniform sampler2D lnPal;
          vec3 lnPalC(float row, float col) { return textureLod(lnPal, vec2((col + 0.5) / 8.0, (row + 0.5) / 8.0), 0.0).rgb; }
          float lnCat(vec4 s) { return min(floor(s.g * 8.0), 6.0); }     // white (nothing captured) = sky
          float lnHash(vec3 p) { return fract(sin(dot(p, vec3(12.9898, 78.233, 37.719))) * 43758.5453); }
          // Colour of one line family (1 light · 2 middle · 3 dark). Each family
          // decides on its own whether this object shows in glass green or in its
          // natural colour, so one reflected building mixes both, layer over layer.
          vec3 lnFam(float cat, float fam, float vr) {
            float h = fract(vr * (fam < 1.5 ? 1.0 : fam < 2.5 ? 7.13 : 3.71) + fam * 0.137);
            float alt = (lnColor.x > 1.5 && h < lnColor.w) ? 4.0 : 0.0;
            return lnPalC(cat, fam + alt);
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

          // Hatch with the coarse and fine line sets kept apart: x = coarse, y = fine
          vec2 lnHatchC2(float x, float fwx, float base, float targetPx, float halfW) {
            float L = max(log2(max(targetPx * fwx / base, 1e-6)), 0.0);
            float k0 = floor(L); float f = L - k0;
            float sF = base * exp2(k0); float sC = sF * 2.0;
            return vec2(lnLineC(x / sC, fwx / sC, halfW), lnLineC(x / sF, fwx / sF, halfW) * (1.0 - smoothstep(0.5, 1.0, f)));
          }
          // lay one line family: coarse lines full colour, finer lines a lighter shade
          void lnLay(inout float ink, inout vec3 cc, vec2 cf, vec3 col) {
            ink = max(ink, max(cf.x, cf.y));
            cc = mix(cc, mix(col, vec3(1.0), 0.35), cf.y);
            cc = mix(cc, col, cf.x);
          }
          vec3 lnBoxDir(vec3 P, vec3 R) {
            vec3 Rs = R + sign(R + 1e-9) * 1e-5;
            vec3 t1 = (lnBoxMax - P) / Rs, t2 = (lnBoxMin - P) / Rs;
            vec3 tm = max(t1, t2);
            float t = max(min(min(tm.x, tm.y), tm.z), 0.0);
            return (P + R * t) - lnProbePos;
          }

          // Reflection tone seen at point Pc on a surface facing n (one lookup).
          float lnToneAt(vec3 Pc, vec3 n, vec3 I, out vec4 s4) {
            vec3 d = lnBoxDir(Pc, reflect(I, n));
            if (lnOpt.w > 1.5) d = lnBoxDir(Pc, I);
            s4 = lnCubeC(vec3(d.x * lnOpt.y, d.y, d.z * lnOpt.z));
            float F = pow(1.0 - abs(dot(I, n)), 2.0);
            return smoothstep(0.08, 0.65, clamp((1.0 - s4.r) * lnHatch.y * (0.45 + 0.55 * F), 0.0, 1.0));
          }

          // One glyph cell: tone → mark, category → colour. Returns colour over paper (rgb), ink (a).
          vec4 lnGlyphMark(float tc, float catC, float vrC, vec2 g, vec2 sc, float w, float hc, float ridge, vec3 paper) {
            float n = lnStyle.z;
            float tf = tc * n, i0 = floor(tf), fr = tf - i0;
            float mw = lnGlyph.w > 0.001 ? smoothstep(0.5 - lnGlyph.w * 0.5, 0.5 + lnGlyph.w * 0.5, fr) : step(0.5, fr);
            float ka = lnGlyphIndex(i0, n), kb = lnGlyphIndex(min(i0 + 1.0, n), n);
            // the mark's shape says how dark, its colour says what is reflected:
            // dot/dash light · slash/plus/cross middle · asterisk/hash/tile dark
            vec3 colA = lnFam(catC, ka < 2.5 ? 1.0 : ka < 5.5 ? 2.0 : 3.0, vrC);
            vec3 colB = lnFam(catC, kb < 2.5 ? 1.0 : kb < 5.5 ? 2.0 : 3.0, vrC);
            // sparse warm accents (full colour only): some light marks change colour,
            // and a few empty cells get a stipple dot, more along the LED ridges
            bool accOn = lnColor.x > 1.5 && hc < lnColor.z * 0.07 * ridge;
            vec3 acc = lnPalC(7.0, floor(fract(hc * 97.31) * 8.0));
            if (accOn && ka < 2.5) { colA = acc; if (ka < 0.5) ka = 1.0; }
            if (accOn && kb < 2.5) { colB = acc; if (kb < 0.5) kb = 1.0; }
            float ga = lnGlyphInk(ka, g, sc, w);
            float gb = lnGlyphInk(kb, g, sc, w);
            float ink = mix(ga, gb, mw);
            return vec4(mix(paper, mix(colA, colB, mw), ink), ink);
          }

          // Close-level glyph cell with nc columns per unit (detail levels merge columns
          // on faces turned away). Returns colour (rgb) + ink (a).
          vec4 lnCloseGlyph(float nc, vec3 P, vec3 ax, float uL, float vL, float ch, vec3 R, float F, vec3 paper, float w) {
            float cw = 3.07 / nc;
            vec2 gq = vec2(uL / cw + lnGlyph.z, vL / ch);
            vec2 cell = floor(gq), g = gq - cell;
            vec2 sc = vec2(1.0 / max(fwidth(gq.x), 1e-5), 1.0 / max(fwidth(gq.y), 1e-5));   // px per cell
            float hc = lnHash(vec3(cell, dot(vLnOrigin, vec3(1.0, 7.0, 13.0))));
            float ridge = (abs(cell.x + 0.5 - lnGlyph.z - nc * 0.5) < 0.75) ? 3.0 : 1.0;
            vec3 Pc = P + ax * ((cell.x + 0.5 - lnGlyph.z) * cw - uL) + vec3(0.0, (cell.y + 0.5) * ch - vL, 0.0);
            vec3 dcd = lnBoxDir(Pc, R);
            vec4 c4 = lnCubeC(vec3(dcd.x * lnOpt.y, dcd.y, dcd.z * lnOpt.z));
            float catC = lnCat(c4), vrC = c4.b;
            float tc = smoothstep(0.08, 0.65, clamp((1.0 - c4.r) * lnHatch.y * (0.45 + 0.55 * F), 0.0, 1.0));
            vec4 o = lnGlyphMark(tc, catC, vrC, g, sc, w, hc, ridge, paper);
            // cells too small to read (zoomed far out): fall back to an even tone
            float fb = smoothstep(7.0, 4.0, min(sc.x, sc.y));
            float ink = mix(o.a, tc * 0.55, fb);
            vec3 cc = mix(o.rgb, mix(paper, lnFam(catC, 2.0, vrC), tc * 0.55), fb);
            // debug 3: show the cell grid
            if (lnOpt.w > 2.5 && lnOpt.w < 3.5) ink = mod(cell.x + cell.y, 2.0) * 0.35 + (1.0 - smoothstep(0.5, 1.5, min(min(g.x, 1.0 - g.x) * sc.x, min(g.y, 1.0 - g.y) * sc.y)));
            return vec4(cc, ink);
          }

          // Tone (v1) and Hatch (A) line families for a given tone. baseV = spacing unit of
          // the horizontals (the close level keeps v1's; the mid level locks them to the floor).
          vec4 lnLines(float tone, float v, float fwv, float baseV, float d1, float fw1, float d2, float fw2,
                       float base, float tp, float hw, vec3 paper, vec3 cL, vec3 cM, vec3 cD) {
            float ink = 0.0; vec3 cc = paper;
            if (lnStyle.x < 0.5) {
              // Tone (v1): line width follows the tone, dense lines average to grey
              float a1 = lnHatchL(v, fwv, baseV, tp, hw * smoothstep(0.02, 0.4, tone) * 1.5);
              float a2 = lnHatchL(d1, fw1, base, tp * 1.15, hw * smoothstep(0.4, 0.75, tone) * 1.3);
              float a3 = lnHatchL(d2, fw2, base, tp * 1.15, hw * smoothstep(0.7, 1.0, tone) * 1.2);
              ink = max(max(a1, a2), a3);
              cc = mix(mix(mix(cc, cL, a1), cM, a2), cD, a3);
            } else {
              // Hatch (A): tone stepped into levels; each level ADDS one family of
              // fixed-weight lines: 1 sparse horizontals · 2 all horizontals ·
              // 3 + diagonals · 4 + cross-diagonals · 5 + extra horizontals in between
              float lv = floor(tone * lnStyle.y + 0.5);
              float w = max(hw, 0.5);
              float t1 = tp * 1.6;                         // wider than v1 so lines read as lines
              if (lv >= 1.0) lnLay(ink, cc, lnHatchC2(v, fwv, baseV, t1 * 2.0, w), cL);
              if (lv >= 2.0) lnLay(ink, cc, lnHatchC2(v, fwv, baseV, t1, w), cL);
              if (lv >= 3.0) lnLay(ink, cc, lnHatchC2(d1, fw1, base, t1 * 1.2, w), cM);
              if (lv >= 4.0) lnLay(ink, cc, lnHatchC2(d2, fw2, base, t1 * 1.2, w), cD);
              if (lv >= 5.0) lnLay(ink, cc, lnHatchC2(v, fwv, baseV, t1 * 0.5, w), cD);
            }
            return vec4(cc, ink);
          }
          // smooth value noise in plan (metres): nearby points get nearby values, so a
          // column of units that shifts a little from floor to floor keeps its threshold
          float lnVNoise(vec2 p, float seed) {
            vec2 i = floor(p), f = p - i; f = f * f * (3.0 - 2.0 * f);
            float a = lnHash(vec3(i, seed)), b = lnHash(vec3(i + vec2(1.0, 0.0), seed));
            float c = lnHash(vec3(i + vec2(0.0, 1.0), seed)), d = lnHash(vec3(i + vec2(1.0, 1.0), seed));
            return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
          }
          // a line of constant pixel width at distance dpx (pixels)
          float lnPxLine(float dpx, float halfW) { return 1.0 - smoothstep(halfW - 0.5, halfW + 0.5, dpx); }

          // ── Step 4: night (compiled only with LNNIGHT) ──────────────────────────
          #ifdef LNNIGHT
          // P7 phosphor, two layers: a quick blue-white flash and a long yellow-green
          // afterglow. dt = seconds since the star / beam / ring / plane passed this
          // point. Worked out from the clock alone (no stored frames), so scrubbing
          // the timeline and offline renders always match.
          void lnP7(float dt, float amp, float tauG, inout float fl, inout float gl) {
            if (dt < 0.0) return;
            fl = max(fl, amp * exp(-dt / 0.09));
            gl = max(gl, amp * exp(-dt / max(tauG, 0.01)));
          }
          // all LED events of the sequence at strip point p (key = which strip)
          void lnLedEvents(vec3 p, vec2 key, out float fl, out float gl) {
            fl = 0.0; gl = 0.0;
            float S = lnNight.y, tau = lnNight.z;
            float yTop = lnCenter.w, yBot = lnCenter.y;
            // 1 · falling stars: each strip gets its own start time and speed, so the
            //     sweep down the towers is uneven; the afterglow draws the tail
            float tS = lnSeq.x;
            if (S > tS) {
              float k1 = lnHash(vec3(key, 3.1)), k2 = lnHash(vec3(key, 5.3)), k3 = lnHash(vec3(key, 8.7));
              float v = mix(22.0, 48.0, k2);
              float d0 = k1 * lnSeq2.z;
              lnP7((S - tS - d0) - (yTop - p.y) / v, 1.0, tau * 0.4, fl, gl);
              if (k3 > 0.55) {
                float v2 = mix(18.0, 40.0, k3);
                lnP7((S - tS - d0 - 1.5 - k3 * 3.0) - (yTop - p.y) / v2, 0.75, tau * 0.4, fl, gl);
              }
            }
            // 2 · radar: one full rotation, against the camera's turn
            float tR = lnSeq.y;
            if (S > tR) {
              float az = atan(p.z - lnCenter.z, p.x - lnCenter.x);
              float dA = mod(lnNight2.w * (az - lnSeq2.x), 6.2831853);
              float dtR = (S - tR) - dA / max(lnSeq2.y, 0.01);
              float amp = 1.0, tg = tau;
              // contacts: a few spots that keep glowing much longer after the beam passes
              for (int k = 0; k < 7; k++) {
                float fk = float(k);
                float ca = fk * 0.9 + 0.4, cy = mix(yBot, yTop, 0.12 + fk * 0.12);
                vec3 c = vec3(lnCenter.x + cos(ca) * 38.0, cy, lnCenter.z + sin(ca) * 38.0);
                float dd = length((p - c) * vec3(1.0, 0.7, 1.0));
                float m = 1.0 - smoothstep(6.0, 12.0, dd);
                amp = max(amp, 1.0 + 0.4 * m); tg = max(tg, mix(tau, tau * 5.0, m));
              }
              lnP7(dtR, amp, tg, fl, gl);
            }
            // 3 · pings: rings expand from a point on the plaza and climb the facades
            float tP = lnSeq.z;
            if (S > tP) {
              vec3 src = vec3(lnCenter.x + 70.0, yBot - 20.0, lnCenter.z + 60.0);
              float d = distance(p, src);
              float att = 1.0 - 0.45 * smoothstep(80.0, 320.0, d);
              for (int k = 0; k < 3; k++) lnP7((S - tP - float(k) * 3.4) - d / 30.0, att, tau, fl, gl);
            }
            // 4 · volumetric slices: three planes pass through the building; the last
            //     is level and rises to the top, which ends the sequence
            float tL = lnSeq.w;
            if (S > tL) {
              vec3 c = vec3(lnCenter.x, 0.5 * (yBot + yTop), lnCenter.z);
              vec3 n0 = normalize(vec3(0.62, 0.55, 0.56)), n1 = normalize(vec3(-0.70, 0.38, 0.60));
              float q0 = dot(p - c, n0), q1 = dot(p - c, n1);
              lnP7((S - tL) - (q0 + 110.0) / 220.0 * 9.0, 1.0, tau, fl, gl);
              lnP7((S - tL - 5.5) - (110.0 - q1) / 220.0 * 9.0, 1.0, tau, fl, gl);
              lnP7((S - tL - 11.0) - (p.y - yBot) / (yTop - yBot) * 12.0, 1.0, tau * 1.2, fl, gl);
            }
          }
          // day drawing → night drawing: light paper becomes dark, dark ink becomes a
          // dim warm grey; a little of the original colour is kept
          vec3 lnNightMap(vec3 c) {
            float L = dot(c, vec3(0.299, 0.587, 0.114));
            return mix(lnNP, lnNI, 1.0 - L) + (c - L) * 0.22;
          }
          #endif
        #endif`,
        CUSTOM_FRAGMENT_BEFORE_FRAGCOLOR: `#ifdef LINESTYLE
          {
            vec3 P = vPositionW;
            vec3 N = normalize(normalW);
            vec3 outc = vec3(1.0);
            vec3 lnEmit = vec3(0.0);                  // night: light added after the night map
            float lnNl = 0.0;                         // night: how far night has reached this point
            #ifdef LNNIGHT
              // the sunset climbs: lower floors fall into shadow first
              float yN = clamp((P.y - lnCenter.y) / max(lnCenter.w - lnCenter.y, 1.0), 0.0, 1.0);
              lnNl = smoothstep(yN - 0.12, yN + 0.04, lnNight.x * 1.2 - 0.06);
            #endif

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
              // g: category, b: variation (per building block / patch of ground)
              float vr = lnHash(vec3(floor(P.xz / (lnKind < 10.5 ? 28.0 : 45.0)), lnStyle.w));
              outc = vec3(t, (lnStyle.w + 0.5) / 8.0, vr);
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
              vec4 s4 = lnCubeC(d);
              float r = s4.r;
              float cat = lnCat(s4), vr = s4.b;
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

              // colour: the paper behind the marks takes a pale glass tint, strongest
              // near the base and on the south faces (+Z is south), as in Axon Mapping
              float south = clamp(N.z * 0.5 + 0.5, 0.0, 1.0);
              float low = 1.0 - clamp((P.y - lnBoxMin.y) / 160.0, 0.0, 1.0);
              vec3 paper = mix(vec3(1.0), lnPalC(cat, 0.0), lnColor.y * (0.3 + 0.4 * south + 0.3 * low));
              vec3 cc = paper;
              vec3 cL = lnFam(cat, 1.0, vr), cM = lnFam(cat, 2.0, vr), cD = lnFam(cat, 3.0, vr);

              // the facade-unit cell grid (glyphs, and accent stippling in the other styles)
              float H = lnUnit.y;                           // floor height (3.5, or 4.0 on tall floors with detail levels on)
              float uL = dot(P - vLnOrigin, ax), vL = P.y - vLnOrigin.y;
              float cw = 3.07 / lnGlyph.x, ch = H / lnGlyph.y;
              vec2 gq = vec2(uL / cw + lnGlyph.z, vL / ch);
              vec2 cell = floor(gq), g = gq - cell;
              vec2 sc = vec2(1.0 / max(fwidth(gq.x), 1e-5), 1.0 / max(fwidth(gq.y), 1e-5));   // px per cell
              float hc = lnHash(vec3(cell, dot(vLnOrigin, vec3(1.0, 7.0, 13.0))));
              // the middle column of each unit carries the LED ridge: stipple gathers there
              float ridge = (abs(cell.x + 0.5 - lnGlyph.z - lnGlyph.x * 0.5) < 0.75) ? 3.0 : 1.0;
              bool lodOn = lnLod.x > 0.5 && lnUnit.x > 0.5;

              // ── CLOSE level (= the drawing as it was before step 2) ──
              // horizontal lines first: they run across all the panes of a face, so a
              // reflected building shows as a patch of lines cut by the scallops
              float ink = 0.0;
              if (lnStyle.x < 1.5) {
                vec4 o = lnLines(tone, v, fwv, base, d1, fw1, d2, fw2, base, tp, hw, paper, cL, cM, cD);
                cc = o.rgb; ink = o.a;
              } else {
                // Glyphs (experiment B): cells fixed to each facade unit. Columns divide
                // the 3.07 m unit (7 ≈ one per pane), rows divide the floor.
                // With detail levels on, a face turned away from the camera merges its
                // columns so the cells stay wide enough to read (crossfaded, no pop).
                float w = max(hw, 0.5);
                float ncA = lnGlyph.x, ncB = lnGlyph.x, mf = 0.0;
                if (lodOn) {
                  vec3 uA0 = normalize(vec3(vLnAxisA.x, 0.0, vLnAxisA.z) + 1e-6);
                  float ai = dot(uA0, I);
                  float wpx = lnLod.y * sqrt(max(1.0 - ai * ai, 0.0));     // unit width on screen, px
                  float cf = clamp(wpx / 8.0, 2.0, lnGlyph.x);
                  ncA = floor(cf); ncB = min(ncA + 1.0, lnGlyph.x); mf = cf - ncA;
                }
                vec4 o = lnCloseGlyph(ncA, P, ax, uL, vL, ch, R, F, paper, w);
                if (mf > 0.001 && ncB > ncA) o = mix(o, lnCloseGlyph(ncB, P, ax, uL, vL, ch, R, F, paper, w), mf);
                cc = o.rgb; ink = o.a;
              }

              // sparse warm stipple in the line styles (full colour only), gathered on the ridges
              if (lnStyle.x < 1.5 && lnColor.x > 1.5 && hc < lnColor.z * 0.05 * ridge) {
                float dt = lnGlyphInk(1.0, g, sc, max(hw, 0.5) * 1.2) * smoothstep(4.0, 7.0, min(sc.x, sc.y));
                cc = mix(cc, lnPalC(7.0, floor(fract(hc * 97.31) * 8.0)), dt);
              }

              // ── Step 2: detail levels ──
              // up = px per facade unit, one value for the whole frame (from the zoom), so
              // the whole view changes level together and a turntable never pops.
              //   close (> lnLod.z px): the drawing above, pane by pane
              //   mid: one cell per half unit per half floor, each half reading its own facing
              //   far (< lnLod.w px): floor lines + soft vertical streaks per half unit
              float wC = 1.0, wM = 0.0, wF = 0.0, sl = 0.0;
              if (lodOn) {
                float up = lnLod.y;
                wC = smoothstep(lnLod.z * 0.8, lnLod.z * 1.25, up);
                wF = 1.0 - smoothstep(lnLod.w * 0.8, lnLod.w * 1.25, up);
                wM = clamp(1.0 - wC - wF, 0.0, 1.0);
                // the unit's own frame: A along the unit (0 → 3.07 m), B outward (the bulge)
                vec3 uA = normalize(vec3(vLnAxisA.x, 0.0, vLnAxisA.z) + 1e-6);
                vec3 uB = normalize(vec3(vLnAxisB.x, 0.0, vLnAxisB.z) + 1e-6);
                float xu = dot(P - vLnOrigin, uA);
                float yu = P.y - vLnOrigin.y;                 // -H … 0 (origin = top of the floor)
                float side = step(1.535, xu);                 // 0 left half · 1 right half of the bay
                // the three panes of each half face about 22.5° off the bay's axis
                vec3 nS = normalize((side > 0.5 ? 0.381 : -0.381) * uA + 0.924 * uB);
                float fwx = max(fwidth(xu), 1e-5), fwy = max(fwidth(yu), 1e-5);
                float lw = max(hw, 0.5);

                vec3 cMid = paper; float iMid = 0.0;
                if (wM > 0.001) {
                  vec2 gq2 = vec2(xu / 1.535, yu / (H * 0.5));
                  vec2 cell2 = floor(gq2), g2 = gq2 - cell2;
                  vec3 Pc = vLnOrigin + uA * ((cell2.x + 0.5) * 1.535) + uB * 0.3 + vec3(0.0, (cell2.y + 0.5) * H * 0.5, 0.0);
                  vec4 s2; float tm = lnToneAt(Pc, nS, I, s2);
                  float catM = lnCat(s2), vrM = s2.b;
                  if (lnStyle.x > 1.5) {
                    vec2 sc2 = vec2(1.0 / max(fwidth(gq2.x), 1e-5), 1.0 / max(fwidth(gq2.y), 1e-5));
                    float hc2 = lnHash(vec3(cell2, dot(vLnOrigin, vec3(1.0, 7.0, 13.0))));
                    vec4 o = lnGlyphMark(tm, catM, vrM, g2, sc2, lw, hc2, 1.0, paper);
                    cMid = o.rgb; iMid = o.a;
                  } else {
                    // horizontals locked to the floor (spacing = floor / 2^k), tone per cell
                    vec4 o = lnLines(tm, yu, fwy, H / 64.0, d1, fw1, d2, fw2, base, tp, hw, paper,
                                     lnFam(catM, 1.0, vrM), lnFam(catM, 2.0, vrM), lnFam(catM, 3.0, vrM));
                    cMid = o.rgb; iMid = o.a;
                  }
                }

                vec3 cFar = paper; float iFar = 0.0;
                if (wF > 0.001) {
                  // a streak runs down each half-unit column; it shows wherever the reflection
                  // there is darker than that column's own threshold, so darker bands gather
                  // more streaks. Sampled at every height, so streaks start and stop softly.
                  float xs = side > 0.5 ? 2.30 : 0.77;
                  vec3 Ps = vLnOrigin + uA * xs + uB * 0.3 + vec3(0.0, yu, 0.0);
                  vec4 s3; float ts = clamp(lnToneAt(Ps, nS, I, s3) * lnLod2.w, 0.0, 1.0);
                  float catF = lnCat(s3), vrF = s3.b;
                  vec2 colKey = Ps.xz / 1.2;                        // where this streak stands, in plan
                  float th1 = 0.1 + 0.75 * clamp(lnVNoise(colKey, 3.0) * 1.6 - 0.3, 0.0, 1.0);
                  float th2 = 0.6 + 0.35 * lnVNoise(colKey, 7.0);
                  float s1 = lnPxLine(abs(xu - xs) / fwx, lw) * smoothstep(th1 - 0.05, th1 + 0.05, ts);
                  float s2 = lnPxLine(abs(xu - xs - (side > 0.5 ? 0.42 : -0.42)) / fwx, lw) * smoothstep(th2 - 0.05, th2 + 0.05, ts);
                  vec3 fc = lnFam(catF, ts < 0.4 ? 1.0 : ts < 0.7 ? 2.0 : 3.0, vrF);
                  float ha = lnHash(vec3(floor(colKey), 11.0));      // a few warm streaks (full colour)
                  if (lnColor.x > 1.5 && ha < lnColor.z * 0.12) fc = lnPalC(7.0, floor(fract(ha * 97.31) * 8.0));
                  iFar = max(s1, s2);
                  cFar = mix(paper, fc, iFar);
                }

                cc = cc * wC + cMid * wM + cFar * wF;
                ink = ink * wC + iMid * wM + iFar * wF;

                // structure drawn in the glass at a constant pixel width once the real
                // mullions get thinner than a pixel (mid and far)
                float sW = 1.0 - smoothstep(lnLod.z * 0.9, lnLod.z * 1.6, up);
                if (sW > 0.001) {
                  // floor line at the top of each unit; every 2nd / 4th … floor when they crowd
                  float floorPx = H / 3.07 * up * 0.816;
                  float k = max(log2(7.0 / max(floorPx, 1e-3)), 0.0);
                  float k0 = floor(k), kf = k - k0;
                  float fi = floor(vLnOrigin.y / H + 0.5);
                  float keep = mix(step(mod(fi, exp2(k0)), 0.5), step(mod(fi, exp2(k0 + 1.0)), 0.5), smoothstep(0.3, 0.9, kf));
                  float fl = lnPxLine(-yu / fwy, lw) * keep * lnLod2.x;
                  // unit joints (the valleys) and the ridge crease; they fade as units crowd
                  float jt = lnPxLine(xu / fwx, lw) * lnLod2.y * smoothstep(3.0, 7.0, up);
                  float cr = lnPxLine(abs(xu - 1.535) / fwx, lw) * lnLod2.z * smoothstep(5.0, 10.0, up);
                  sl = max(max(fl, jt), cr) * sW;
                }
              }

              // outlines of what is reflected (edges inside a pane, not between panes)
              float flatN = 1.0 - smoothstep(0.01, 0.06, length(fwidth(N)));
              float er = smoothstep(0.05, 0.18, fwidth(r)) * flatN * lnOpt.x * (wC + 0.5 * wM);
              ink = max(ink, er);
              cc = mix(cc, cD, er);
              ink = max(ink, sl);
              cc = mix(cc, lnInk, sl);

              if (lnColor.x > 0.5 && lnOpt.w < 0.5) outc = cc;
              else outc = (lnOpt.w > 0.5 && lnOpt.w < 2.5) ? vec3(r) : mix(vec3(1.0), lnInk, clamp(ink, 0.0, 1.0));
              // debug 4: which detail level (blue close · green mid · orange far)
              if (lnOpt.w > 3.5) {
                vec3 lc = vec3(0.35, 0.55, 1.0) * wC + vec3(0.25, 0.75, 0.35) * wM + vec3(1.0, 0.55, 0.15) * wF;
                outc = mix(mix(vec3(1.0), lnInk, clamp(ink, 0.0, 1.0)), lc, lnUnit.x > 0.5 ? 0.45 : 0.0);
              }
              #ifdef LNNIGHT
                // reflections fade as the light goes
                outc = mix(outc, vec3(1.0), 0.85 * lnNl);
                if (lnUnit.x > 0.5) {
                  vec3 nA = normalize(vec3(vLnAxisA.x, 0.0, vLnAxisA.z) + 1e-6);
                  vec3 nB = normalize(vec3(vLnAxisB.x, 0.0, vLnAxisB.z) + 1e-6);
                  float xn = dot(P - vLnOrigin, nA), yn = P.y - vLnOrigin.y;
                  float Hn = lnUnit.w;
                  // warm interior lights: units switch on one by one, spottily, with a
                  // short flicker; brightest mid-floor, dimmer near the slabs
                  float hu = lnHash(vec3(floor(vLnOrigin.xz * 2.0 + 0.5), floor(vLnOrigin.y + 0.5)));
                  float over = lnNight2.x - hu * 0.999;
                  if (over > 0.0) {
                    float flick = over < 0.02 ? step(0.45, lnHash(vec3(hu * 91.0, floor(lnNight.y * 18.0), 2.0))) : 1.0;
                    float prof = 0.55 + 0.45 * sin(3.14159 * clamp(-yn / Hn, 0.0, 1.0));
                    lnEmit += vec3(1.0, 0.64, 0.26) * 0.11 * prof * flick * lnNl;
                  }
                  // the LED strip at the ridge, seen through the convex pane, with
                  // shifted copies in the angled panes either side (they move as the
                  // camera turns) and a soft spill of light on the glass
                  vec3 sp = vLnOrigin + nA * 1.535 + nB * 0.2; sp.y = P.y;
                  float fl, gl;
                  lnLedEvents(sp, floor(sp.xz * 2.0 + 0.5), fl, gl);
                  float fwx = max(fwidth(xn), 1e-5);
                  float dx = abs(xn - 1.535);
                  float core = lnPxLine(dx / fwx, max(0.04 / fwx, 0.6));
                  float io = dot(normalize(lnView), nA);
                  float o1 = 0.5 + 0.3 * io, o2 = 0.5 - 0.3 * io, wg = max(0.1, 1.5 * fwx);
                  float gh = (exp(-pow((xn - 1.535 - o1) / wg, 2.0)) + exp(-pow((xn - 1.535 + o2) / wg, 2.0))) * 0.45 * lnNight2.z;
                  float halo = exp(-pow(dx / 0.6, 2.0)) * 0.18;
                  vec3 col = vec3(0.80, 0.88, 1.0) * fl + vec3(0.62, 0.86, 0.20) * gl + vec3(0.22, 0.40, 0.12) * lnNight2.y;
                  lnEmit += col * (core + gh + halo) * lnNight.w * lnNl;
                }
              #endif
            }
            #ifdef LNNIGHT
              if (lnKind < 9.5) outc = mix(outc, lnNightMap(outc), lnNl) + lnEmit;
            #endif
            color = vec4(outc, 1.0);
          }
        #endif`
      };
    }
  }

  const LINE_MATS = [];
  function lineMat(name, kind, tone, cat, unitH) {
    const m = new BABYLON.StandardMaterial(name, scene);
    m.disableLighting = true;
    m.backFaceCulling = true;
    m.transparencyMode = BABYLON.Material.MATERIAL_OPAQUE;
    m.lnPlugin = new LinePlugin(m, kind, tone, cat, unitH);
    LINE_MATS.push(m);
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
    paper: lineMat("ln_paper", 0), glass: lineMat("ln_glass", 1), ink: lineMat("ln_ink", 2),
    // facade-unit glass knows its floor height, for the detail levels (step 2)
    glassU35: lineMat("ln_glass_u35", 1, 1, 0, 3.5), glassU40: lineMat("ln_glass_u40", 1, 1, 0, 4.0)
  };
  const unitGlass = (m) => m.name.startsWith("I|FacadeUnit_4.0|") ? M.glassU40 : m.name.startsWith("I|FacadeUnit_") ? M.glassU35 : M.glass;
  // Lines in the drawing: floor lines (X mullion), vertical mullions at the
  // ridges and joints (Z mullions), columns, trellis, railings. The deep
  // horizontal fins (Y mullions) and the LED strips stay paper for now.
  const isInk = (m) => /X mullion|Z mullions|columns/i.test(m.name) || m._part === "facade_railings" ||
    ["aluminum_dark", "walnut_black"].includes(m._mat);
  for (const m of meshes) {
    m.material = m._mat === "glass_green" ? unitGlass(m) : isInk(m) ? M.ink : M.paper;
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
  G.center = [bldg.center.x, bldg.min.y, bldg.center.z, bldg.max.y];   // night: plan centre, base, top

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
    // tone, then category: 0 ground · 1 vegetation · 2 water · 3 city · 4 road · 5 trellis/dark
    building: lineMat("pr_building", 10, 0.86, 3),
    road: lineMat("pr_road", 11, 0.32, 4), lots: lineMat("pr_lots", 11, 0.72, 0), sidewalk: lineMat("pr_sidewalk", 11, 0.82, 0),
    park: lineMat("pr_park", 11, 0.5, 1), water: lineMat("pr_water", 11, 0.22, 2), dark: lineMat("pr_dark", 11, 0.3, 5),
    grass: lineMat("pr_grass", 11, 0.55, 1), light: lineMat("pr_light", 11, 0.8, 0), mid: lineMat("pr_mid", 11, 0.62, 0)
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

  let playing = true, secPerTurn = 90, lastT = performance.now(), offline = false;
  let tile = null;                                    // set while rendering a tiled still
  scene.onBeforeRenderObservable.add(() => {
    const now = performance.now(), dt = Math.min(0.1, (now - lastT) / 1000); lastT = now;
    if (playing && !offline) cam.alpha += (2 * Math.PI / secPerTurn) * dt;
    for (const x of EXT) if (x.beforeRender) x.beforeRender(offline ? 0 : dt, offline);
    const a = engine.getAspectRatio(cam);
    cam.orthoTop = orthoHalf; cam.orthoBottom = -orthoHalf; cam.orthoLeft = -orthoHalf * a; cam.orthoRight = orthoHalf * a;
    cam.panningSensibility = 1400 / orthoHalf;
    cam.target.subtractToRef(cam.position, G.view); G.view.normalize();
    if (tile) {                                       // tiled still: this frame is one piece of a bigger picture
      cam.orthoLeft = tile.l; cam.orthoRight = tile.r; cam.orthoTop = tile.t; cam.orthoBottom = tile.b;
    }
    // step 2: px per 3.07 m facade unit, measured in line pixels (so "same look" renders
    // pick the same level as the preview, and "finer" renders a closer one)
    const fullH = tile ? tile.fullH : engine.getRenderHeight();
    G.unitPx = 3.07 * fullH / pxScale() / (2 * orthoHalf);
  });

  // ── Outlines: edge detection on depth + normals ───────────────────────────
  let gbr = scene.enableGeometryBufferRenderer();
  const T = BABYLON.GeometryBufferRenderer;
  const depthTex = () => gbr.getGBuffer().textures[gbr.getTextureIndex(T.DEPTH_TEXTURE_TYPE)];
  const normalTex = () => gbr.getGBuffer().textures[gbr.getTextureIndex(T.NORMAL_TEXTURE_TYPE)];
  const smoothstep = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  const E = { width: 1, depthTh: 0.6, normalCos: Math.cos(BABYLON.Tools.ToRadians(75)) };

  BABYLON.Effect.ShadersStore["lnEdgesFragmentShader"] = `
    precision highp float;
    varying vec2 vUV;
    uniform sampler2D textureSampler; uniform sampler2D lnDepth; uniform sampler2D lnNormal;
    uniform vec2 lnTexel; uniform vec4 lnEdge; uniform vec3 lnInk; uniform vec4 lnEdge2;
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
      // far detail level (lnEdge2.x → 1): ignore depth steps smaller than lnEdge2.y metres (6 m)
      // (the sunshade fins), keep silhouettes and setbacks
      float dTh = mix(lnEdge.y, max(lnEdge.y, lnEdge2.y), lnEdge2.x);
      float e = smoothstep(dTh, dTh * 2.0, lap);
      vec4 nc = nrm(vUV);
      vec4 n1 = nrm(vUV - vec2(o.x, 0.0)), n2 = nrm(vUV + vec2(o.x, 0.0));
      vec4 n3 = nrm(vUV - vec2(0.0, o.y)), n4 = nrm(vUV + vec2(0.0, o.y));
      float m = min(min(dot(nc.xyz, n1.xyz), dot(nc.xyz, n2.xyz)), min(dot(nc.xyz, n3.xyz), dot(nc.xyz, n4.xyz)));
      float valid = nc.w * n1.w * n2.w * n3.w * n4.w;
      float en = valid * (1.0 - smoothstep(lnEdge.z - 0.06, lnEdge.z + 0.06, m));
      if (lnEdge2.x > 0.001) {
        // a fold must also show between samples a few px either side, so features
        // thinner than that (fins less than a pixel deep) leave no outline
        vec2 o2 = o * lnEdge2.z;
        vec4 a1 = nrm(vUV - vec2(o2.x, 0.0)), a2 = nrm(vUV + vec2(o2.x, 0.0));
        vec4 b1 = nrm(vUV - vec2(0.0, o2.y)), b2 = nrm(vUV + vec2(0.0, o2.y));
        float wide = a1.w * a2.w * b1.w * b2.w * (1.0 - smoothstep(lnEdge.z - 0.06, lnEdge.z + 0.06, min(dot(a1.xyz, a2.xyz), dot(b1.xyz, b2.xyz))));
        en *= mix(1.0, wide, lnEdge2.x);
      }
      e = max(e, en);
      gl_FragColor = vec4(mix(c, lnInk, e), 1.0);
    }`;
  const edges = new BABYLON.PostProcess("lnEdges", "lnEdges", ["lnTexel", "lnEdge", "lnInk", "lnEdge2"], ["lnDepth", "lnNormal"],
    1.0, cam, BABYLON.Texture.BILINEAR_SAMPLINGMODE, engine);
  edges.samples = 4;                                  // MSAA for the drawing itself
  edges.onApply = (eff) => {
    eff.setFloat2("lnTexel", 1 / edges.width, 1 / edges.height);
    eff.setFloat4("lnEdge", E.width * pxScale(), E.depthTh, E.normalCos, gbr.normalsAreUnsigned ? 1 : 0);
    // night: outlines turn from ink to a dim warm grey as the sun goes
    const nk = G.nightOn ? G.nightGlobal : 0, NI = G.nt.ink;
    eff.setFloat3("lnInk", INK[0] + (NI[0] - INK[0]) * nk, INK[1] + (NI[1] - INK[1]) * nk, INK[2] + (NI[2] - INK[2]) * nk);
    // step 2: fade out outlines of sub-pixel features as the view reaches the far level
    const farE = G.lod ? 1 - smoothstep(G.lodFar, G.lodFar * 2, G.unitPx) : 0;
    eff.setFloat4("lnEdge2", farE, 6.0, 2.5, 0);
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
  const COLOUR_NAMES = ["", "_greens", "_colourC"];
  const styleName = () => (STYLE_NAMES[G.style] || "style" + G.style) + COLOUR_NAMES[G.colour] + (G.lod ? "_lod" : "") + (G.nightOn ? "_night" : "");
  $("style").addEventListener("change", (e) => { G.style = +e.target.value; });
  bindRange("levels", (v) => v.toFixed(0), (v) => { G.levels = v; });
  bindRange("glyphSteps", (v) => v.toFixed(0), (v) => { G.glyphSteps = v; });
  bindRange("glyphCols", (v) => v.toFixed(0), (v) => { G.glyphCols = v; });
  bindRange("glyphRows", (v) => v.toFixed(0), (v) => { G.glyphRows = v; });
  bindRange("glyphOffset", (v) => v.toFixed(2), (v) => { G.glyphOffset = v; });
  bindRange("glyphBlend", (v) => v.toFixed(2), (v) => { G.glyphBlend = v; });
  $("colour").addEventListener("change", (e) => { G.colour = +e.target.value; });
  bindRange("tint", (v) => v.toFixed(2), (v) => { G.tint = v; });
  bindRange("accents", (v) => v.toFixed(2), (v) => { G.accents = v; });
  bindRange("natural", (v) => v.toFixed(2), (v) => { G.natural = v; });
  bindRange("glassGreen", (v) => (v > 0 ? "leaf " : v < 0 ? "teal " : "") + v.toFixed(2), (v) => { G.glassGreen = v; buildPalette(); });
  bindRange("sat", (v) => v.toFixed(2), (v) => { G.sat = v; buildPalette(); });
  // step 2: detail levels
  $("lod").addEventListener("change", (e) => { G.lod = +e.target.value; });
  bindRange("lodClose", (v) => v.toFixed(0), (v) => { G.lodClose = v; });
  bindRange("lodFar", (v) => v.toFixed(0), (v) => { G.lodFar = v; });
  bindRange("floorLines", (v) => v.toFixed(2), (v) => { G.floorLines = v; });
  bindRange("joints", (v) => v.toFixed(2), (v) => { G.joints = v; });
  bindRange("creases", (v) => v.toFixed(2), (v) => { G.creases = v; });
  bindRange("streaks", (v) => v.toFixed(2), (v) => { G.streaks = v; });
  const lodName = () => {
    if (!G.lod) return "off";
    const u = G.unitPx, c = G.lodClose, f = G.lodFar;
    return u >= c * 1.25 ? "close" : u > c * 0.8 ? "close/mid blend" : u >= f * 1.25 ? "mid" : u > f * 0.8 ? "mid/far blend" : "far";
  };
  $("structure").addEventListener("change", (e) => { G.structure = +e.target.value; INK = G.structure ? INK_GREEN : INK_BLACK; });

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
      recorder = null; $("recBtn").textContent = "Record live"; $("recBtn").classList.remove("on");
    };
    if (!playing) $("playBtn").click();
    recorder.start(250);
    $("recBtn").textContent = "Stop"; $("recBtn").classList.add("on");
    setTimeout(() => { if (recorder) recorder.stop(); }, secs * 1000);
  });

  // ── Offline render (step 1): every frame rendered at full quality, however
  // long it takes, at a fixed time step, then encoded to MP4 (WebCodecs) or
  // saved as numbered PNG frames. Optional 2× supersampling: the frame is drawn
  // at twice the size and scaled down, which smooths every line.
  const OUT_SIZES = { "1080": [1920, 1080], "1440": [2560, 1440], "2160": [3840, 2160] };
  const BITRATES = { "1080": 30e6, "1440": 45e6, "2160": 90e6 };
  let cancelOffline = false;

  // keep the edge-detection buffers the same size as the frame
  function refreshGbr() {
    const t = gbr.getGBuffer().textures[0];
    const sz = t.getSize();
    if (sz.width !== engine.getRenderWidth() || sz.height !== engine.getRenderHeight()) {
      scene.disableGeometryBufferRenderer();
      gbr = scene.enableGeometryBufferRenderer();
    }
  }
  async function waitReady() { await scene.whenReadyAsync(); for (let i = 0; i < 3; i++) scene.render(); }

  // shared setup/teardown around an offline job
  // lineH: height of the whole picture (differs from h only for tiled stills)
  async function beginOffline(w, h, ss, detail, lineH) {
    offline = true; cancelOffline = false;
    engine.stopRenderLoop(loop);
    const prev = { hsl: engine.getHardwareScalingLevel(), samples: edges.samples };
    engine.setHardwareScalingLevel(1);
    engine.setSize(w * ss, h * ss);
    // detail "same": lines keep the look of the preview, just sharper
    // detail "fine": lines are sized in output pixels, so a bigger frame holds more of them
    const cssH = canvas.clientHeight || h;
    pxOverride = detail === "same" ? ((lineH || h) / cssH) * ss : ss;
    edges.samples = ss > 1 ? 1 : 4;                      // supersampling already smooths
    refreshGbr();
    await waitReady();
    const out = document.createElement("canvas"); out.width = w; out.height = h;
    const ctx = out.getContext("2d", { alpha: false });
    ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = "high";
    return { prev, out, ctx };
  }
  function endOffline(job) {
    pxOverride = null;
    edges.samples = job.prev.samples;
    engine.setHardwareScalingLevel(job.prev.hsl);
    engine.resize();
    refreshGbr();
    offline = false; lastT = performance.now();
    engine.runRenderLoop(loop);
  }
  function grab(job) {                                    // render one frame into the output canvas
    scene.render();
    job.ctx.drawImage(canvas, 0, 0, job.out.width, job.out.height);
  }
  function fileBase(w, h, ss) {
    return `plundertectonics_lines_${styleName()}_sp${G.spacing}_st${G.strength}_w${G.weight}_${w}x${h}${ss > 1 ? "_ss" + ss : ""}`;
  }
  function download(blob, name) {
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  }
  function loadScript(src) {
    return new Promise((res, rej) => { const s = document.createElement("script"); s.src = src; s.onload = res; s.onerror = () => rej(new Error("couldn't load " + src)); document.head.appendChild(s); });
  }

  // opts (from night.js): { secs, label } — render a set length, e.g. the whole night sequence
  async function renderOffline(opts) {
    opts = opts || {};
    const [w, h] = OUT_SIZES[$("outSize").value];
    const ss = +$("outSS").value, fps = +$("outFps").value, detail = $("outDetail").value, fmt = $("outFormat").value;
    const lenSel = $("outLen").value;
    const secs = opts.secs || (lenSel === "full" ? secPerTurn : +lenSel);
    const frames = Math.round(secs * fps);
    const dAlpha = (2 * Math.PI / secPerTurn) / fps;
    const alpha0 = cam.alpha;
    let dir = null, encoder = null, muxer = null;

    if (fmt === "png") {
      try { dir = await window.showDirectoryPicker({ mode: "readwrite" }); }
      catch (e) { status("Frame export cancelled."); return; }
    } else {
      if (typeof VideoEncoder === "undefined") { status("This browser can't encode video here. Choose PNG frames."); return; }
      if (typeof Mp4Muxer === "undefined") {
        status("Loading the MP4 writer…");
        try { await loadScript("https://cdn.jsdelivr.net/npm/mp4-muxer@5/build/mp4-muxer.min.js"); }
        catch (e) { status("Couldn't load the MP4 writer (offline?). Choose PNG frames."); return; }
      }
      const cfg = { codec: h > 1440 ? "avc1.640033" : "avc1.640032", width: w, height: h, bitrate: BITRATES[$("outSize").value],
                    framerate: fps, latencyMode: "quality", avc: { format: "avc" } };
      if (!(await VideoEncoder.isConfigSupported(cfg)).supported) { status("H.264 at this size isn't supported here. Try a smaller size or PNG frames."); return; }
      muxer = new Mp4Muxer.Muxer({ target: new Mp4Muxer.ArrayBufferTarget(), video: { codec: "avc", width: w, height: h, frameRate: fps }, fastStart: "in-memory" });
      let encErr = null;
      encoder = new VideoEncoder({ output: (chunk, meta) => muxer.addVideoChunk(chunk, meta), error: (e) => { encErr = e; } });
      encoder.configure(cfg);
      encoder._err = () => encErr;
    }

    $("renderBtn").textContent = "Cancel"; $("renderBtn").classList.add("on");
    const job = await beginOffline(w, h, ss, detail);
    const t0 = performance.now();
    for (const x of EXT) if (x.offlineStart) x.offlineStart(opts);
    try {
      for (let i = 0; i < frames; i++) {
        if (cancelOffline) break;
        cam.alpha = alpha0 + i * dAlpha;
        for (const x of EXT) if (x.offlineFrame) x.offlineFrame(i, fps);
        grab(job);
        if (encoder) {
          if (encoder._err()) throw encoder._err();
          const vf = new VideoFrame(job.out, { timestamp: Math.round(i * 1e6 / fps), duration: Math.round(1e6 / fps) });
          encoder.encode(vf, { keyFrame: i % (fps * 2) === 0 });
          vf.close();
          while (encoder.encodeQueueSize > 4) await new Promise((r) => setTimeout(r, 5));
        } else {
          const blob = await new Promise((r) => job.out.toBlob(r, "image/png"));
          const fh = await dir.getFileHandle(`frame_${String(i).padStart(5, "0")}.png`, { create: true });
          const ws = await fh.createWritable(); await ws.write(blob); await ws.close();
        }
        if (i % 3 === 0) {
          const el = (performance.now() - t0) / 1000, left = el / (i + 1) * (frames - i - 1);
          status(`Rendering frame ${i + 1} of ${frames} · ${w}×${h}${ss > 1 ? " (2× supersampled)" : ""}\nabout ${Math.ceil(left)} s left`);
          await new Promise((r) => setTimeout(r, 0));        // let the page breathe
        }
      }
      if (encoder) {
        status("Finishing the video file…");
        await encoder.flush(); encoder.close(); muxer.finalize();
        if (!cancelOffline) download(new Blob([muxer.target.buffer], { type: "video/mp4" }), fileBase(w, h, ss) + (opts.label || "") + `_${fps}fps_${Date.now()}.mp4`);
      }
      status(cancelOffline ? "Render cancelled." : `Done: ${frames} frames${dir ? " saved to the folder you chose" : ""}.`);
    } catch (e) {
      console.error(e); status("Render failed: " + e.message);
    } finally {
      cam.alpha = alpha0;
      for (const x of EXT) if (x.offlineEnd) x.offlineEnd();
      endOffline(job);
      $("renderBtn").textContent = "Render video"; $("renderBtn").classList.remove("on");
    }
  }

  async function saveStill() {
    const [w, h] = OUT_SIZES[$("outSize").value];
    const ss = +$("outSS").value, detail = $("outDetail").value;
    const job = await beginOffline(w, h, ss, detail);
    try {
      grab(job);
      const blob = await new Promise((r) => job.out.toBlob(r, "image/png"));
      download(blob, fileBase(w, h, ss) + `_still_${Date.now()}.png`);
      status(`Saved a ${w}×${h} still.`);
    } finally { endOffline(job); }
  }

  $("renderBtn").addEventListener("click", () => { if (offline) { cancelOffline = true; return; } renderOffline(); });
  // night.js starts its sequence render through this; the same button then cancels it
  async function renderSequence(secs, label) {
    if (offline) { cancelOffline = true; return; }
    $("renderBtn").textContent = "Cancel";
    await renderOffline({ secs, label });
  }
  // Tiled still for print (step 2): the picture is drawn as 1920×1080 pieces, each with
  // a 32 px margin so outlines at the seams match, then stitched into one PNG.
  // Line weights and detail levels are worked out for the whole picture, not the piece.
  async function saveTiledStill(W, H) {
    const ss = +$("outSS").value, detail = $("outDetail").value;
    const TW = 1920, TH = 1080, MG = 32;
    const nx = Math.ceil(W / TW), ny = Math.ceil(H / TH);
    let big;
    try {
      big = document.createElement("canvas"); big.width = W; big.height = H;
      var bctx = big.getContext("2d", { alpha: false });
      if (!bctx) throw new Error("no canvas");
    } catch (e) { status("This browser can't hold a picture that big. Try a smaller still size."); return; }
    $("stillBtn").textContent = "Cancel"; $("stillBtn").classList.add("on");
    const job = await beginOffline(TW + 2 * MG, TH + 2 * MG, ss, detail, H);
    const halfH = orthoHalf, halfW = orthoHalf * W / H;
    const t0 = performance.now();
    try {
      for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
        if (cancelOffline) break;
        const x0 = i * TW - MG, y0 = j * TH - MG, x1 = x0 + TW + 2 * MG, y1 = y0 + TH + 2 * MG;
        tile = { l: -halfW + 2 * halfW * x0 / W, r: -halfW + 2 * halfW * x1 / W,
                 t: halfH - 2 * halfH * y0 / H, b: halfH - 2 * halfH * y1 / H, fullH: H * ss };
        scene.render(); scene.render();                 // second pass: edge buffers match this piece
        const cw = Math.min(TW, W - i * TW), chh = Math.min(TH, H - j * TH);
        bctx.drawImage(canvas, MG * ss, MG * ss, cw * ss, chh * ss, i * TW, j * TH, cw, chh);
        status(`Rendering piece ${j * nx + i + 1} of ${nx * ny} · ${W}×${H}`);
        await new Promise((r) => setTimeout(r, 0));
      }
    } finally { tile = null; endOffline(job); $("stillBtn").textContent = "Save still"; $("stillBtn").classList.remove("on"); }
    if (cancelOffline) { status("Still cancelled."); return; }
    status("Writing the PNG…");
    const blob = await new Promise((r) => big.toBlob(r, "image/png"));
    if (!blob) { status("Couldn't write a PNG that big. Try a smaller still size."); return; }
    download(blob, fileBase(W, H, ss) + `_still_${Date.now()}.png`);
    status(`Saved a ${W}×${H} still (${nx * ny} pieces, ${((performance.now() - t0) / 1000).toFixed(0)} s).`);
  }
  $("stillBtn").addEventListener("click", () => {
    if (offline) { cancelOffline = true; return; }
    const sz = $("stillSize").value;
    if (sz === "same") saveStill();
    else { const W = +sz; saveTiledStill(W, Math.round(W * 9 / 16)); }
  });

  // dashed guide showing what a 16:9 output frame will contain
  function placeGuide() {
    const g = $("frameGuide"), W = window.innerWidth, H = window.innerHeight;
    const fw = H * 16 / 9;
    g.style.width = fw + "px"; g.style.height = H + "px"; g.style.left = (W - fw) / 2 + "px"; g.style.top = "0px";
  }
  $("showGuide").addEventListener("change", (e) => { $("frameGuide").style.display = e.target.checked ? "block" : "none"; placeGuide(); });
  window.addEventListener("resize", placeGuide);

  window.lines = { scene, engine, cam, gbr, probe, G, E, meshes, getZoom: () => orthoHalf, setZoom: (z) => { orthoHalf = z; },
    // used by js/night.js
    EXT, LINE_MATS, edges, bldg, status, renderSequence, isOffline: () => offline, isPlaying: () => playing,
    secPerTurn: () => secPerTurn };

  // ── Step 4: night. js/night.js is loaded the first time night is switched on ──
  async function setNight(on) {
    if (on && !window.LnNight) {
      status("Loading the night sequence…");
      try { await loadScript("js/night.js?v=" + Date.now()); }
      catch (e) { status("Couldn't load js/night.js."); $("night").value = "0"; return; }
      window.LnNight.init(window.lines);
    }
    if (window.LnNight) window.LnNight.setOn(on);
  }
  $("night").addEventListener("change", (e) => setNight(e.target.value === "1"));

  status("Compiling shaders…");
  scene.executeWhenReady(() => {
    setInterval(() => {
      if (offline) return;
      $("lodNow").textContent = `Now: ${G.unitPx.toFixed(1)} px per unit → ${lodName()}`;
      status(`${engine.getFps().toFixed(0)} fps · ${canvas.width}×${canvas.height} px\n` +
             `Drag to turn · right-drag to pan · scroll to zoom`);
    }, 500);
  });
  const loop = () => scene.render();
  engine.runRenderLoop(loop);
  window.addEventListener("resize", () => { if (!offline) engine.resize(); });
})().catch((e) => {
  console.error(e);
  document.getElementById("status").textContent = "Error: " + e.message + " (see browser console)";
});
