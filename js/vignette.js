// ─────────────────────────────────────────────────────────────────────────────
// VIGNETTES (vignettes.html) — true-perspective 4:3 stills of the turntable model
//
// Three layers:
//   1 scene data ... every surface writes what it is and how lit it is
//                    (tone, category, sun visibility) — or, for glass and ink,
//                    its finished colour (the turntable's facade glyphs)
//   2 entourage .... trees on SiteTOPO, people and stones on Courts, generated
//                    (no modelled geometry needed), lit and shadowed like the rest
//   3 ASCII stage .. a post-process turns the scene data into character cells of a
//                    constant on-screen size: a character ramp per category, flow
//                    strokes for grass, the Agnes Martin field for the sky
// Day = white paper, Axon Mapping palette, sun + cascaded shadows (Yiwu, date, time).
// Night = black, the turntable's P7 LEDs at a chosen moment, warm interiors, bloom.
// Stills render in tiles (off-axis projection per piece), so any size works.
// ─────────────────────────────────────────────────────────────────────────────
(async function () {
  const $ = (id) => document.getElementById(id);
  const status = (t) => { $("status").textContent = t; };
  const B = BABYLON;

  const canvas = $("c");
  const engine = new B.Engine(canvas, true, { preserveDrawingBuffer: false, stencil: false, antialias: false });
  const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
  let quality = 1;
  let pxOverride = null;                                   // device px per design px while rendering
  const pxScale = () => pxOverride !== null ? pxOverride : quality * dpr;

  const scene = new B.Scene(engine);
  scene.useRightHandedSystem = true;
  scene.clearColor = new B.Color4(1, 1, 1, 0);              // alpha 0 = sky for the ASCII stage
  scene.ambientColor = new B.Color3(0, 0, 0);
  scene.skipPointerMovePicking = true;

  // ── Settings ──────────────────────────────────────────────────────────────
  const G = {
    night: false, date: "2026-03-21", minutes: 900,
    sun: new B.Vector3(0.5, 0.8, 0.3).normalize(),
    cam: B.Vector3.Zero(),
    probePos: B.Vector3.Zero(), boxMin: B.Vector3.Zero(), boxMax: B.Vector3.Zero(),
    // glass (turntable)
    style: 2, levels: 5, glyphSteps: 8, glyphCols: 7, glyphRows: 7, glyphOffset: 0, glyphBlend: 0,
    spacing: 6, strength: 1.6, weight: 1, redge: 0.6,
    colour: 2, tint: 0.5, accents: 0.5, natural: 0.35, glassGreen: 0, sat: 1,
    lodClose: 50, lodFar: 14, floorLines: 0.45, joints: 0.6, creases: 0.35, streaks: 1.2,
    // light
    ambient: 0.32, shadowLines: 0.8, shadowGlass: 0.7,
    // ASCII stage
    cell: 9, density: 1, grass: 0.9, field: 0.5, fieldOver: 0.12, edge: 1,
    // night (still: the sunset is over, the LEDs are frozen at one moment)
    nt: { S: 17, tau: 1.4, led: 1.2, ghost: 0.6, idle: 0.05, interior: 0.3, warm: 0.7, bloom: 1 },
    center: [0, 0, 0, 1], warmBox: [0, 0, 0, 0],
    // entourage
    trees: 1, people: 1, stones: 1, seed: 2611
  };
  const LED_T = { stars: 11.5, radar: 28, ping: 37, slice: 52, end: 79 };
  const LED_PHASES = [[0, "Sunset"], [LED_T.stars, "Falling stars"], [LED_T.radar, "Radar sweep"], [LED_T.ping, "Pings"], [LED_T.slice, "Slices"], [LED_T.end - 3, "Afterglow"]];
  const phaseName = (t) => { let n = LED_PHASES[0][1]; for (const [s, name] of LED_PHASES) if (t >= s) n = name; return n; };
  const INK = [0.07, 0.08, 0.075], NIGHT_INK = [0.34, 0.32, 0.29], NIGHT_PAPER = [0.018, 0.02, 0.028];

  G.blank = B.RawTexture.CreateRGBATexture(new Uint8Array([255, 255, 255, 255]), 1, 1, scene);

  // ── Glass palette (the turntable's, from Axon Mapping) ────────────────────
  const GLASS_PALETTE = [
    ["#b2edcf", "#79bb94", "#4a8463", "#2e6446", "#b39a66", "#bdb6a8", "#6f6458", "#4a4038"],
    ["#a9e3c6", "#9ebe5a", "#47805f", "#2f6b4c", "#dcbc52", "#8dbd55", "#5c9a45", "#3f7a3c"],
    ["#b4e3cb", "#86b2d6", "#4f86b5", "#3d6fa0", "#3f8a7d", "#9fbde0", "#3f8a7d", "#2a6a50"],
    ["#93d3b0", "#8fdab4", "#5e9a78", "#24503a", "#c47a45", "#7d9dc0", "#8f887d", "#45403a"],
    ["#b4e3cb", "#74c49e", "#4a8566", "#1b3326", "#a5532e", "#8f8579", "#5f554c", "#4c433a"],
    ["#b4e3cb", "#7c8792", "#46535f", "#26303a", "#c8471f", "#5a6672", "#2e3944", "#222b33"],
    ["#c6d7ea", "#a9e3c6", "#74c49e", "#5fb28c", "#8a7ea6", "#9fbde0", "#739dd5", "#5b87c7"],
    ["#c99a35", "#dcbc52", "#d77a34", "#a5532e", "#b86f5c", "#e3b08a", "#8a7ea6", "#8d8a3a"]
  ];
  const hexRgb = (h) => [1, 3, 5].map((i) => parseInt(h.substr(i, 2), 16));
  function greenRgb([R, Gc, Bc], k) {
    if (!k) return [R, Gc, Bc];
    let [r, g, b] = [R, Gc, Bc].map((v) => v / 255);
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
  const clamp255 = (v) => Math.max(0, Math.min(255, Math.round(v)));
  const glassPalData = new Uint8Array(8 * 8 * 4);
  let glassPalTex = null;
  function buildGlassPalette() {
    for (let row = 0; row < 8; row++) for (let col = 0; col < 8; col++) {
      let c = hexRgb(GLASS_PALETTE[row][col]);
      if (row < 7 && col < 4) c = greenRgb(c, G.glassGreen);
      c = satRgb(c, G.sat);
      const i = (row * 8 + col) * 4;
      glassPalData[i] = clamp255(c[0]); glassPalData[i + 1] = clamp255(c[1]); glassPalData[i + 2] = clamp255(c[2]); glassPalData[i + 3] = 255;
    }
    if (glassPalTex) glassPalTex.update(glassPalData);
  }
  buildGlassPalette();
  glassPalTex = B.RawTexture.CreateRGBATexture(glassPalData, 8, 8, scene, false, false, B.Texture.NEAREST_SAMPLINGMODE);
  glassPalTex.wrapU = glassPalTex.wrapV = B.Texture.CLAMP_ADDRESSMODE;

  // ── Categories for the ASCII stage ────────────────────────────────────────
  // ramp: characters light → dark (index 0 is what a fully lit surface shows)
  // colours: light · middle · dark (in sun) and the same in shadow, from Axon Mapping
  const C = { STRUCT: 0, GRASS: 1, COURT: 2, PAVE: 3, ROAD: 4, CITY: 5, TRELLIS: 6, WATER: 7, TREE: 8, TRUNK: 9, PERSON: 10, STONE: 11, WALL: 12, LAMP: 13 };
  const CATS = [
    /* 0 struct  */ { ramp: " .'-:=", col: ["#c9c5bc", "#a19d95", "#66635d", "#8f8c86", "#66635d", "#4a4844"] },
    /* 1 grass   */ { ramp: " .,'", col: ["#8dbd55", "#5c9a45", "#3f7a3c", "#3f7a3c", "#2f5f3a", "#24402a"], flow: true },
    /* 2 court   */ { ramp: " .:;+*", col: ["#b3ada2", "#8f8c86", "#66635d", "#66635d", "#4a4844", "#3a3937"] },
    /* 3 pave    */ { ramp: " .,:;=", col: ["#c9c5bc", "#a3a09a", "#7c7973", "#6b6862", "#55534e", "#3a3937"] },
    /* 4 road    */ { ramp: " -=#", col: ["#8f8579", "#5f554c", "#4c433a", "#4c433a", "#3a3937", "#2b2b2b"] },
    /* 5 city    */ { ramp: " .:-=+*#%@", col: ["#8f887d", "#766f65", "#45403a", "#5a5855", "#45403a", "#2b2a28"] },
    /* 6 trellis */ { ramp: " .-=+#H", col: ["#7c8792", "#46535f", "#26303a", "#46535f", "#2e3944", "#222b33"] },
    /* 7 water   */ { ramp: " -~~=", col: ["#86b2d6", "#4f86b5", "#3d6fa0", "#3d6fa0", "#2f5a86", "#24476b"] },
    /* 8 tree    */ { ramp: " .oQ8&@", col: ["#8fb04f", "#5f7e3a", "#34432c", "#5f7e3a", "#34432c", "#263222"] },
    /* 9 trunk   */ { ramp: " |!lI", col: ["#857b70", "#574e45", "#463d35", "#574e45", "#463d35", "#34302b"] },
    /* 10 person */ { ramp: "o@#&8", col: ["#3d4a3a", "#1f3a2e", "#16271f", "#2c3a2c", "#1f3a2e", "#16271f"] },
    /* 11 stone  */ { ramp: " .oO0@", col: ["#bdb6a8", "#8f8579", "#6f6458", "#8f8579", "#6f6458", "#4a4038"] },
    /* 12 wall   */ { ramp: ":#%@", col: ["#4a4744", "#363432", "#141414", "#363432", "#141414", "#141414"] },
    /* 13 lamp   */ { ramp: " |", col: ["#5a5855", "#45403a", "#2b2a28", "#45403a", "#2b2a28", "#2b2a28"] },
    /* 14 spare  */ { ramp: " .", col: ["#c9c5bc", "#a19d95", "#66635d", "#8f8c86", "#66635d", "#4a4844"] },
    /* 15 spare  */ { ramp: " .", col: ["#c9c5bc", "#a19d95", "#66635d", "#8f8c86", "#66635d", "#4a4844"] }
  ];
  // warm accents (Axon Mapping stipple plates): ochre gold orange rust brick peach violet olive
  const ACCENTS = ["#c99a35", "#dcbc52", "#d77a34", "#a5532e", "#b86f5c", "#e3b08a", "#8a7ea6", "#8d8a3a"];
  // palette texture: 8 columns × 17 rows (16 categories + accents)
  const catPalData = new Uint8Array(8 * 17 * 4);
  let catPalTex = null;
  function buildCatPalette() {
    for (let r = 0; r < 17; r++) for (let c = 0; c < 8; c++) {
      const hex = r < 16 ? (CATS[r].col[c] || "#ffffff") : ACCENTS[c];
      const v = satRgb(hexRgb(hex), G.sat), i = (r * 8 + c) * 4;
      catPalData[i] = clamp255(v[0]); catPalData[i + 1] = clamp255(v[1]); catPalData[i + 2] = clamp255(v[2]); catPalData[i + 3] = 255;
    }
    if (catPalTex) catPalTex.update(catPalData);
  }
  buildCatPalette();
  catPalTex = B.RawTexture.CreateRGBATexture(catPalData, 8, 17, scene, false, false, B.Texture.NEAREST_SAMPLINGMODE);
  catPalTex.wrapU = catPalTex.wrapV = B.Texture.CLAMP_ADDRESSMODE;

  // character atlas: 16 × 16 cells of 64 px; row = category, column = ramp step
  const atlas = new B.DynamicTexture("vgAtlas", { width: 1024, height: 1024 }, scene, true, B.Texture.TRILINEAR_SAMPLINGMODE);
  {
    const ctx = atlas.getContext();
    ctx.clearRect(0, 0, 1024, 1024);
    ctx.fillStyle = "#fff"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.font = "600 46px ui-monospace, 'SF Mono', Menlo, Consolas, 'Liberation Mono', monospace";
    CATS.forEach((cat, r) => { [...cat.ramp].forEach((ch, c) => { if (ch !== " ") ctx.fillText(ch, c * 64 + 32, r * 64 + 34); }); });
    atlas.update(true);
    atlas.wrapU = atlas.wrapV = B.Texture.CLAMP_ADDRESSMODE;
  }
  const rampLenGLSL = "float vgRampN(float c) {\n" + CATS.map((k, i) => `  if (c < ${i}.5) return ${k.ramp.length}.0;`).join("\n") + "\n  return 2.0;\n}";

  // ── Material plugin ───────────────────────────────────────────────────────
  // kind: 0 data surface · 1 glass · 2 ink · 3 lamp · 10/11 reflection-probe tones
  class VgPlugin extends B.MaterialPluginBase {
    constructor(material, kind, tone, cat, unitH) {
      super(material, "VgStyle", 200, { VGSTYLE: false });
      this.kind = kind; this.tone = tone === undefined ? 0 : tone; this.cat = cat || 0; this.unitH = unitH || 0;
      this._enable(true);
    }
    prepareDefines(defines) { defines.VGSTYLE = true; }
    isCompatible(lang) { return lang === B.ShaderLanguage.GLSL; }
    getClassName() { return "VgPlugin"; }
    getSamplers(samplers) { for (let i = 0; i < 6; i++) samplers.push("lnFace" + i); samplers.push("lnPal"); }
    getUniforms() {
      return {
        ubo: [
          { name: "lnKind", size: 1, type: "float" }, { name: "lnTone", size: 1, type: "float" },
          { name: "lnCam", size: 3, type: "vec3" }, { name: "lnProbePos", size: 3, type: "vec3" },
          { name: "lnBoxMin", size: 3, type: "vec3" }, { name: "lnBoxMax", size: 3, type: "vec3" },
          { name: "lnSun", size: 3, type: "vec3" }, { name: "lnHatch", size: 4, type: "vec4" },
          { name: "lnOpt", size: 4, type: "vec4" }, { name: "lnInk", size: 3, type: "vec3" },
          { name: "lnStyle", size: 4, type: "vec4" }, { name: "lnGlyph", size: 4, type: "vec4" },
          { name: "lnColor", size: 4, type: "vec4" }, { name: "lnLod", size: 4, type: "vec4" }, { name: "lnLod2", size: 4, type: "vec4" },
          { name: "lnUnit", size: 4, type: "vec4" }, { name: "lnShade", size: 4, type: "vec4" },
          { name: "lnNight", size: 4, type: "vec4" }, { name: "lnNight2", size: 4, type: "vec4" },
          { name: "lnSeq", size: 4, type: "vec4" }, { name: "lnSeq2", size: 4, type: "vec4" },
          { name: "lnCenter", size: 4, type: "vec4" }, { name: "lnWarm", size: 4, type: "vec4" },
          { name: "lnNP", size: 3, type: "vec3" }, { name: "lnNI", size: 3, type: "vec3" }
        ],
        fragment: `#ifdef VGSTYLE
          uniform float lnKind; uniform float lnTone; uniform vec3 lnCam; uniform vec3 lnProbePos;
          uniform vec3 lnBoxMin; uniform vec3 lnBoxMax; uniform vec3 lnSun; uniform vec4 lnHatch;
          uniform vec4 lnOpt; uniform vec3 lnInk; uniform vec4 lnStyle; uniform vec4 lnGlyph; uniform vec4 lnColor;
          uniform vec4 lnLod; uniform vec4 lnLod2; uniform vec4 lnUnit; uniform vec4 lnShade;
          uniform vec4 lnNight; uniform vec4 lnNight2; uniform vec4 lnSeq; uniform vec4 lnSeq2;
          uniform vec4 lnCenter; uniform vec4 lnWarm; uniform vec3 lnNP; uniform vec3 lnNI;
        #endif`
      };
    }
    bindForSubMesh(ubo) {
      const S = pxScale(), n = G.nt;
      ubo.updateFloat("lnKind", this.kind);
      ubo.updateFloat("lnTone", this.tone);
      ubo.updateVector3("lnCam", G.cam);
      ubo.updateVector3("lnProbePos", G.probePos);
      ubo.updateVector3("lnBoxMin", G.boxMin);
      ubo.updateVector3("lnBoxMax", G.boxMax);
      ubo.updateVector3("lnSun", G.sun);
      // x spacing px · y reflection strength · z half line width px · w design-px scale
      ubo.updateFloat4("lnHatch", G.spacing * S, G.strength, 0.6 * G.weight * S, S);
      // x reflected outlines · y flip X · z flip Z · w night
      ubo.updateFloat4("lnOpt", G.redge, 1, 1, G.night ? 1 : 0);
      ubo.updateFloat3("lnInk", INK[0], INK[1], INK[2]);
      ubo.updateFloat4("lnStyle", G.style, G.levels, G.glyphSteps, this.cat);
      ubo.updateFloat4("lnGlyph", G.glyphCols, G.glyphRows, G.glyphOffset, G.glyphBlend);
      ubo.updateFloat4("lnColor", G.colour, G.tint, G.accents, G.natural);
      ubo.updateFloat4("lnLod", 1, 0, G.lodClose, G.lodFar);
      ubo.updateFloat4("lnLod2", G.floorLines, G.joints, G.creases, G.streaks);
      const isU = this.unitH > 0 ? 1 : 0;
      ubo.updateFloat4("lnUnit", isU, isU ? this.unitH : 3.5, 3.07, this.unitH || 3.5);
      // x ambient · y shadow lines on glass · z warm light near towers (night) · w spare
      ubo.updateFloat4("lnShade", G.ambient, G.shadowGlass, n.warm, 0);
      ubo.updateFloat4("lnNight", 1, n.S, n.tau, n.led);
      ubo.updateFloat4("lnNight2", n.interior, n.idle, n.ghost, -1);
      ubo.updateFloat4("lnSeq", LED_T.stars, LED_T.radar, LED_T.ping, LED_T.slice);
      ubo.updateFloat4("lnSeq2", n.theta0 || 0, 0.85, 6, 0);
      ubo.updateFloat4("lnCenter", G.center[0], G.center[1], G.center[2], G.center[3]);
      ubo.updateFloat4("lnWarm", G.warmBox[0], G.warmBox[1], G.warmBox[2], G.warmBox[3]);
      ubo.updateFloat3("lnNP", NIGHT_PAPER[0], NIGHT_PAPER[1], NIGHT_PAPER[2]);
      ubo.updateFloat3("lnNI", NIGHT_INK[0], NIGHT_INK[1], NIGHT_INK[2]);
      ubo.setTexture("lnPal", glassPalTex || G.blank);
      for (let i = 0; i < 6; i++) ubo.setTexture("lnFace" + i, (this.kind === 1 && G.faces) ? G.faces[i] : G.blank);
    }
    getCustomCode(shaderType) {
      if (shaderType === "vertex") {
        return {
          CUSTOM_VERTEX_DEFINITIONS: `#ifdef VGSTYLE
            varying vec3 vLnAxisA; varying vec3 vLnAxisB; varying vec3 vLnOrigin;
          #endif`,
          CUSTOM_VERTEX_MAIN_END: `#ifdef VGSTYLE
            vLnAxisA = (finalWorld * vec4(1.0, 0.0, 0.0, 0.0)).xyz;
            vLnAxisB = (finalWorld * vec4(0.0, 0.0, 1.0, 0.0)).xyz;
            vLnOrigin = finalWorld[3].xyz;
          #endif`
        };
      }
      return {
        CUSTOM_FRAGMENT_DEFINITIONS: `#ifdef VGSTYLE
          uniform sampler2D lnFace0; uniform sampler2D lnFace1; uniform sampler2D lnFace2;
          uniform sampler2D lnFace3; uniform sampler2D lnFace4; uniform sampler2D lnFace5;
          uniform sampler2D lnPal;
          varying vec3 vLnAxisA; varying vec3 vLnAxisB; varying vec3 vLnOrigin;

          vec2 lnFaceUV(vec3 d, vec3 F, vec3 U) {
            vec3 Rt = cross(F, U); float z = dot(d, F);
            return vec2(0.5 + 0.5 * dot(d, Rt) / z, 0.5 + 0.5 * dot(d, U) / z);
          }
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
          vec3 lnPalC(float row, float col) { return textureLod(lnPal, vec2((col + 0.5) / 8.0, (row + 0.5) / 8.0), 0.0).rgb; }
          float lnCat(vec4 s) { return min(floor(s.g * 8.0), 6.0); }
          float lnHash(vec3 p) { return fract(sin(dot(p, vec3(12.9898, 78.233, 37.719))) * 43758.5453); }
          vec3 lnFam(float cat, float fam, float vr) {
            float h = fract(vr * (fam < 1.5 ? 1.0 : fam < 2.5 ? 7.13 : 3.71) + fam * 0.137);
            float alt = (lnColor.x > 1.5 && h < lnColor.w) ? 4.0 : 0.0;
            return lnPalC(cat, fam + alt);
          }
          float lnLine(float x, float fw, float halfW) {
            fw = max(fw, 1e-6);
            float d = abs(fract(x + 0.5) - 0.5) / fw;
            float hw = max(halfW, 0.5);
            float cov = (1.0 - smoothstep(hw - 0.5, hw + 0.5, d)) * clamp(halfW * 2.0, 0.0, 1.0);
            float avg = clamp(2.0 * halfW * fw, 0.0, 1.0);
            return mix(cov, avg, smoothstep(0.22, 0.45, fw));
          }
          float lnHatchL(float x, float fwx, float base, float targetPx, float halfW) {
            float L = max(log2(max(targetPx * fwx / base, 1e-6)), 0.0);
            float k0 = floor(L); float f = L - k0;
            float sF = base * exp2(k0); float sC = sF * 2.0;
            return max(lnLine(x / sC, fwx / sC, halfW), lnLine(x / sF, fwx / sF, halfW) * (1.0 - f));
          }
          float lnLineC(float x, float fw, float halfW) {
            fw = max(fw, 1e-6);
            float d = abs(fract(x + 0.5) - 0.5) / fw;
            return 1.0 - smoothstep(halfW - 0.5, halfW + 0.5, d);
          }
          float lnHatchC(float x, float fwx, float base, float targetPx, float halfW) {
            float L = max(log2(max(targetPx * fwx / base, 1e-6)), 0.0);
            float k0 = floor(L); float f = L - k0;
            float sF = base * exp2(k0); float sC = sF * 2.0;
            return max(lnLineC(x / sC, fwx / sC, halfW), lnLineC(x / sF, fwx / sF, halfW) * (1.0 - smoothstep(0.5, 1.0, f)));
          }
          float lnSeg(vec2 p, vec2 a, vec2 b) {
            vec2 pa = p - a, ba = b - a;
            float h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-6), 0.0, 1.0);
            return length(pa - ba * h);
          }
          float lnGlyphInk(float k, vec2 g, vec2 s, float w) {
            if (k < 0.5) return 0.0;
            vec2 p = (g - 0.5) * s;
            vec2 e = 0.32 * s;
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
          float lnGlyphIndex(float i, float n) { return clamp(floor(i * 8.0 / max(n, 1.0) + 0.5), 0.0, 8.0); }
          vec2 lnHatchC2(float x, float fwx, float base, float targetPx, float halfW) {
            float L = max(log2(max(targetPx * fwx / base, 1e-6)), 0.0);
            float k0 = floor(L); float f = L - k0;
            float sF = base * exp2(k0); float sC = sF * 2.0;
            return vec2(lnLineC(x / sC, fwx / sC, halfW), lnLineC(x / sF, fwx / sF, halfW) * (1.0 - smoothstep(0.5, 1.0, f)));
          }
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
          float lnToneAt(vec3 Pc, vec3 n, vec3 I, out vec4 s4) {
            vec3 d = lnBoxDir(Pc, reflect(I, n));
            s4 = lnCubeC(d);
            float F = pow(1.0 - abs(dot(I, n)), 2.0);
            return smoothstep(0.08, 0.65, clamp((1.0 - s4.r) * lnHatch.y * (0.45 + 0.55 * F), 0.0, 1.0));
          }
          vec4 lnGlyphMark(float tc, float catC, float vrC, vec2 g, vec2 sc, float w, float hc, float ridge, vec3 paper) {
            float n = lnStyle.z;
            float tf = tc * n, i0 = floor(tf), fr = tf - i0;
            float mw = lnGlyph.w > 0.001 ? smoothstep(0.5 - lnGlyph.w * 0.5, 0.5 + lnGlyph.w * 0.5, fr) : step(0.5, fr);
            float ka = lnGlyphIndex(i0, n), kb = lnGlyphIndex(min(i0 + 1.0, n), n);
            vec3 colA = lnFam(catC, ka < 2.5 ? 1.0 : ka < 5.5 ? 2.0 : 3.0, vrC);
            vec3 colB = lnFam(catC, kb < 2.5 ? 1.0 : kb < 5.5 ? 2.0 : 3.0, vrC);
            bool accOn = lnColor.x > 1.5 && hc < lnColor.z * 0.07 * ridge;
            vec3 acc = lnPalC(7.0, floor(fract(hc * 97.31) * 8.0));
            if (accOn && ka < 2.5) { colA = acc; if (ka < 0.5) ka = 1.0; }
            if (accOn && kb < 2.5) { colB = acc; if (kb < 0.5) kb = 1.0; }
            float ink = mix(lnGlyphInk(ka, g, sc, w), lnGlyphInk(kb, g, sc, w), mw);
            return vec4(mix(paper, mix(colA, colB, mw), ink), ink);
          }
          vec4 lnCloseGlyph(float nc, vec3 P, vec3 ax, float uL, float vL, float ch, vec3 R, float F, vec3 paper, float w) {
            float cw = 3.07 / nc;
            vec2 gq = vec2(uL / cw + lnGlyph.z, vL / ch);
            vec2 cell = floor(gq), g = gq - cell;
            vec2 sc = vec2(1.0 / max(fwidth(gq.x), 1e-5), 1.0 / max(fwidth(gq.y), 1e-5));
            float hc = lnHash(vec3(cell, dot(vLnOrigin, vec3(1.0, 7.0, 13.0))));
            float ridge = (abs(cell.x + 0.5 - lnGlyph.z - nc * 0.5) < 0.75) ? 3.0 : 1.0;
            vec3 Pc = P + ax * ((cell.x + 0.5 - lnGlyph.z) * cw - uL) + vec3(0.0, (cell.y + 0.5) * ch - vL, 0.0);
            vec4 c4 = lnCubeC(lnBoxDir(Pc, R));
            float catC = lnCat(c4), vrC = c4.b;
            float tc = smoothstep(0.08, 0.65, clamp((1.0 - c4.r) * lnHatch.y * (0.45 + 0.55 * F), 0.0, 1.0));
            vec4 o = lnGlyphMark(tc, catC, vrC, g, sc, w, hc, ridge, paper);
            float fb = smoothstep(7.0, 4.0, min(sc.x, sc.y));
            float ink = mix(o.a, tc * 0.55, fb);
            vec3 cc = mix(o.rgb, mix(paper, lnFam(catC, 2.0, vrC), tc * 0.55), fb);
            return vec4(cc, ink);
          }
          vec4 lnLines(float tone, float v, float fwv, float baseV, float d1, float fw1, float d2, float fw2,
                       float base, float tp, float hw, vec3 paper, vec3 cL, vec3 cM, vec3 cD) {
            float ink = 0.0; vec3 cc = paper;
            if (lnStyle.x < 0.5) {
              float a1 = lnHatchL(v, fwv, baseV, tp, hw * smoothstep(0.02, 0.4, tone) * 1.5);
              float a2 = lnHatchL(d1, fw1, base, tp * 1.15, hw * smoothstep(0.4, 0.75, tone) * 1.3);
              float a3 = lnHatchL(d2, fw2, base, tp * 1.15, hw * smoothstep(0.7, 1.0, tone) * 1.2);
              ink = max(max(a1, a2), a3);
              cc = mix(mix(mix(cc, cL, a1), cM, a2), cD, a3);
            } else {
              float lv = floor(tone * lnStyle.y + 0.5);
              float w = max(hw, 0.5);
              float t1 = tp * 1.6;
              if (lv >= 1.0) lnLay(ink, cc, lnHatchC2(v, fwv, baseV, t1 * 2.0, w), cL);
              if (lv >= 2.0) lnLay(ink, cc, lnHatchC2(v, fwv, baseV, t1, w), cL);
              if (lv >= 3.0) lnLay(ink, cc, lnHatchC2(d1, fw1, base, t1 * 1.2, w), cM);
              if (lv >= 4.0) lnLay(ink, cc, lnHatchC2(d2, fw2, base, t1 * 1.2, w), cD);
              if (lv >= 5.0) lnLay(ink, cc, lnHatchC2(v, fwv, baseV, t1 * 0.5, w), cD);
            }
            return vec4(cc, ink);
          }
          float lnVNoise(vec2 p, float seed) {
            vec2 i = floor(p), f = p - i; f = f * f * (3.0 - 2.0 * f);
            float a = lnHash(vec3(i, seed)), b = lnHash(vec3(i + vec2(1.0, 0.0), seed));
            float c = lnHash(vec3(i + vec2(0.0, 1.0), seed)), d = lnHash(vec3(i + vec2(1.0, 1.0), seed));
            return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
          }
          float lnPxLine(float dpx, float halfW) { return 1.0 - smoothstep(halfW - 0.5, halfW + 0.5, dpx); }

          // ── Night: P7 LEDs, worked out from one moment of the turntable sequence ──
          void lnP7(float dt, float amp, float tauG, inout float fl, inout float gl) {
            if (dt < 0.0) return;
            fl = max(fl, amp * exp(-dt / 0.09));
            gl = max(gl, amp * exp(-dt / max(tauG, 0.01)));
          }
          void lnLedEvents(vec3 p, vec2 key, out float fl, out float gl) {
            fl = 0.0; gl = 0.0;
            float S = lnNight.y, tau = lnNight.z;
            float yTop = lnCenter.w, yBot = lnCenter.y;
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
            float tR = lnSeq.y;
            if (S > tR) {
              float az = atan(p.z - lnCenter.z, p.x - lnCenter.x);
              float dA = mod(lnNight2.w * (az - lnSeq2.x), 6.2831853);
              float dtR = (S - tR) - dA / max(lnSeq2.y, 0.01);
              float amp = 1.0, tg = tau;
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
            float tP = lnSeq.z;
            if (S > tP) {
              vec3 src = vec3(lnCenter.x + 70.0, yBot - 20.0, lnCenter.z + 60.0);
              float d = distance(p, src);
              float att = 1.0 - 0.45 * smoothstep(80.0, 320.0, d);
              for (int k = 0; k < 3; k++) lnP7((S - tP - float(k) * 3.4) - d / 30.0, att, tau, fl, gl);
            }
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
          vec3 lnNightMap(vec3 c) {
            float L = dot(c, vec3(0.299, 0.587, 0.114));
            return mix(lnNP, lnNI, 1.0 - L) + (c - L) * 0.22;
          }
        #endif`,
        CUSTOM_FRAGMENT_BEFORE_FRAGCOLOR: `#ifdef VGSTYLE
          {
            vec3 P = vPositionW;
            vec3 N = normalize(normalW);
            bool night = lnOpt.w > 0.5;
            // sun: N·L × cast shadow from the cascaded shadow map (Babylon's own lighting)
            float ndl = max(dot(N, lnSun), 0.0);
            float lit = clamp(diffuseBase.r, 0.0, 1.0);
            float sunVis = ndl > 0.04 ? clamp(lit / ndl, 0.0, 1.0) : 0.0;
            vec4 outv = vec4(1.0);

            if (lnKind > 9.5) {
              // ── Reflection probe: a simple toned city ──
              float t = lnTone * (0.62 + 0.38 * max(dot(N, lnSun), 0.0));
              if (lnKind < 10.5 && abs(N.y) < 0.5) {
                float fl = fract(P.y / 3.6);
                vec3 tg = normalize(vec3(-N.z, 0.0, N.x) + 1e-6);
                float bay = fract(dot(P, tg) / 4.2);
                t *= (fl < 0.42) ? 0.5 : 1.0;
                t *= (bay < 0.14) ? 0.78 : 1.0;
              }
              float vr = lnHash(vec3(floor(P.xz / (lnKind < 10.5 ? 28.0 : 45.0)), lnStyle.w));
              outv = vec4(t, (lnStyle.w + 0.5) / 8.0, vr, 1.0);
            } else if (lnKind < 0.5) {
              // ── Data surface: tone (r), category (g), sun visibility or warm light (b), a = 0.5 ──
              float tone, extra;
              if (!night) {
                float lightv = lnShade.x + (1.0 - lnShade.x) * lit + 0.06 * N.y;
                tone = clamp(1.0 - lightv + lnTone, 0.0, 1.0);
                extra = sunVis;
              } else {
                tone = clamp(0.6 - 0.25 * max(N.y, 0.0) + 0.4 * lnTone, 0.0, 1.0);
                vec2 q = max(max(lnWarm.xy - P.xz, P.xz - lnWarm.zw), 0.0);
                extra = clamp(lnShade.z * exp(-length(q) / 24.0) * (1.0 - smoothstep(0.0, 60.0, P.y - lnCenter.y)), 0.0, 1.0);
              }
              outv = vec4(tone, (lnStyle.w + 0.5) / 16.0, extra, 0.5);
            } else if (lnKind < 1.5) {
              // ── Glass: the turntable's facade drawing, detail level chosen per pixel ──
              vec3 I = normalize(P - lnCam);
              vec3 R = reflect(I, N);
              vec4 s4 = lnCubeC(lnBoxDir(P, R));
              float r = s4.r;
              float cat = lnCat(s4), vr = s4.b;
              float cosT = abs(dot(I, N));
              float F = pow(1.0 - cosT, 2.0);
              float dark = clamp((1.0 - r) * lnHatch.y * (0.45 + 0.55 * F), 0.0, 1.0);
              vec3 Nh = normalize(vec3(N.x, 0.0, N.z) + 1e-6);
              vec3 aA = normalize(vec3(vLnAxisA.x, 0.0, vLnAxisA.z) + 1e-6);
              vec3 aB = normalize(vec3(vLnAxisB.x, 0.0, vLnAxisB.z) + 1e-6);
              vec3 ax = abs(dot(aA, Nh)) < abs(dot(aB, Nh)) ? aA : aB;
              float u = dot(P, ax), v = P.y;
              float fwv = fwidth(v);
              float base = 3.07 / 16.0;
              float tp = lnHatch.x, hw = lnHatch.z;
              float tone = smoothstep(0.08, 0.65, dark);
              float d1 = (u + v) * 0.70711, d2 = (u - v) * 0.70711;
              float fw1 = fwidth(d1), fw2 = fwidth(d2);
              float south = clamp(N.z * 0.5 + 0.5, 0.0, 1.0);
              float low = 1.0 - clamp((P.y - lnBoxMin.y) / 160.0, 0.0, 1.0);
              vec3 paper = mix(vec3(1.0), lnPalC(cat, 0.0), lnColor.y * (0.3 + 0.4 * south + 0.3 * low));
              vec3 cc = paper;
              vec3 cL = lnFam(cat, 1.0, vr), cM = lnFam(cat, 2.0, vr), cD = lnFam(cat, 3.0, vr);
              float H = lnUnit.y;
              float uL = dot(P - vLnOrigin, ax), vL = P.y - vLnOrigin.y;
              float ch = H / lnGlyph.y;
              bool lodOn = lnUnit.x > 0.5;
              // px per facade unit at THIS pixel (design px), from the vertical scale
              float up = 3.07 / max(fwv, 1e-5) / lnHatch.w;
              float ink = 0.0;
              if (lnStyle.x < 1.5) {
                vec4 o = lnLines(tone, v, fwv, base, d1, fw1, d2, fw2, base, tp, hw, paper, cL, cM, cD);
                cc = o.rgb; ink = o.a;
              } else {
                float w = max(hw, 0.5);
                float ncA = lnGlyph.x, ncB = lnGlyph.x, mf = 0.0;
                if (lodOn) {
                  vec3 uA0 = normalize(vec3(vLnAxisA.x, 0.0, vLnAxisA.z) + 1e-6);
                  float wpx = 3.07 / max(fwidth(dot(P - vLnOrigin, uA0)), 1e-5) / lnHatch.w;
                  float cf = clamp(wpx / 8.0, 2.0, lnGlyph.x);
                  ncA = floor(cf); ncB = min(ncA + 1.0, lnGlyph.x); mf = cf - ncA;
                }
                vec4 o = lnCloseGlyph(ncA, P, ax, uL, vL, ch, R, F, paper, w);
                if (mf > 0.001 && ncB > ncA) o = mix(o, lnCloseGlyph(ncB, P, ax, uL, vL, ch, R, F, paper, w), mf);
                cc = o.rgb; ink = o.a;
              }
              float wC = 1.0, wM = 0.0, wF = 0.0, sl = 0.0;
              if (lodOn) {
                wC = smoothstep(lnLod.z * 0.8, lnLod.z * 1.25, up);
                wF = 1.0 - smoothstep(lnLod.w * 0.8, lnLod.w * 1.25, up);
                wM = clamp(1.0 - wC - wF, 0.0, 1.0);
                vec3 uA = normalize(vec3(vLnAxisA.x, 0.0, vLnAxisA.z) + 1e-6);
                vec3 uB = normalize(vec3(vLnAxisB.x, 0.0, vLnAxisB.z) + 1e-6);
                float xu = dot(P - vLnOrigin, uA);
                float yu = P.y - vLnOrigin.y;
                float side = step(1.535, xu);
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
                    vec4 o = lnLines(tm, yu, fwy, H / 64.0, d1, fw1, d2, fw2, base, tp, hw, paper,
                                     lnFam(catM, 1.0, vrM), lnFam(catM, 2.0, vrM), lnFam(catM, 3.0, vrM));
                    cMid = o.rgb; iMid = o.a;
                  }
                }
                vec3 cFar = paper; float iFar = 0.0;
                if (wF > 0.001) {
                  float xs = side > 0.5 ? 2.30 : 0.77;
                  vec3 Ps = vLnOrigin + uA * xs + uB * 0.3 + vec3(0.0, yu, 0.0);
                  vec4 s3; float ts = clamp(lnToneAt(Ps, nS, I, s3) * lnLod2.w, 0.0, 1.0);
                  float catF = lnCat(s3), vrF = s3.b;
                  vec2 colKey = Ps.xz / 1.2;
                  float th1 = 0.1 + 0.75 * clamp(lnVNoise(colKey, 3.0) * 1.6 - 0.3, 0.0, 1.0);
                  float th2 = 0.6 + 0.35 * lnVNoise(colKey, 7.0);
                  float s1 = lnPxLine(abs(xu - xs) / fwx, lw) * smoothstep(th1 - 0.05, th1 + 0.05, ts);
                  float s2v = lnPxLine(abs(xu - xs - (side > 0.5 ? 0.42 : -0.42)) / fwx, lw) * smoothstep(th2 - 0.05, th2 + 0.05, ts);
                  vec3 fc = lnFam(catF, ts < 0.4 ? 1.0 : ts < 0.7 ? 2.0 : 3.0, vrF);
                  float ha = lnHash(vec3(floor(colKey), 11.0));
                  if (lnColor.x > 1.5 && ha < lnColor.z * 0.12) fc = lnPalC(7.0, floor(fract(ha * 97.31) * 8.0));
                  iFar = max(s1, s2v);
                  cFar = mix(paper, fc, iFar);
                }
                cc = cc * wC + cMid * wM + cFar * wF;
                ink = ink * wC + iMid * wM + iFar * wF;
                float sW = 1.0 - smoothstep(lnLod.z * 0.9, lnLod.z * 1.6, up);
                if (sW > 0.001) {
                  float floorPx = H / 3.07 * up;
                  float k = max(log2(7.0 / max(floorPx, 1e-3)), 0.0);
                  float k0 = floor(k), kf = k - k0;
                  float fi = floor(vLnOrigin.y / H + 0.5);
                  float keep = mix(step(mod(fi, exp2(k0)), 0.5), step(mod(fi, exp2(k0 + 1.0)), 0.5), smoothstep(0.3, 0.9, kf));
                  float fl = lnPxLine(-yu / fwy, lw) * keep * lnLod2.x;
                  float jt = lnPxLine(xu / fwx, lw) * lnLod2.y * smoothstep(3.0, 7.0, up);
                  float cr = lnPxLine(abs(xu - 1.535) / fwx, lw) * lnLod2.z * smoothstep(5.0, 10.0, up);
                  sl = max(max(fl, jt), cr) * sW;
                }
              }
              float flatN = 1.0 - smoothstep(0.01, 0.06, length(fwidth(N)));
              float er = smoothstep(0.05, 0.18, fwidth(r)) * flatN * lnOpt.x * (wC + 0.5 * wM);
              cc = mix(cc, cD, er);
              cc = mix(cc, lnInk, sl);
              vec3 outc = lnColor.x > 0.5 ? cc : mix(vec3(1.0), lnInk, clamp(max(max(ink, er), sl), 0.0, 1.0));
              // shade and cast shadow on the glass: vertical charcoal lines locked to the
              // facade (Axon Mapping's shadow lines beside the ridges), paper a little darker
              if (!night && lnShade.y > 0.0) {
                float shd = (1.0 - sunVis) * lnShade.y;
                float lines = lnHatchC(u, fwidth(u), base, tp * 0.9, max(hw, 0.5));
                outc = mix(outc, outc * 0.88, clamp(shd * 0.7, 0.0, 1.0));
                outc = mix(outc, vec3(0.353, 0.345, 0.333), clamp(lines * shd * 0.75, 0.0, 1.0));
              }
              if (night) {
                outc = mix(outc, vec3(1.0), 0.85);
                vec3 emit = vec3(0.0);
                if (lnUnit.x > 0.5) {
                  vec3 nA = normalize(vec3(vLnAxisA.x, 0.0, vLnAxisA.z) + 1e-6);
                  vec3 nB = normalize(vec3(vLnAxisB.x, 0.0, vLnAxisB.z) + 1e-6);
                  float xn = dot(P - vLnOrigin, nA), yn = P.y - vLnOrigin.y;
                  float Hn = lnUnit.w;
                  float hu = lnHash(vec3(floor(vLnOrigin.xz * 2.0 + 0.5), floor(vLnOrigin.y + 0.5)));
                  if (lnNight2.x - hu * 0.999 > 0.0) {
                    float prof = 0.55 + 0.45 * sin(3.14159 * clamp(-yn / Hn, 0.0, 1.0));
                    emit += vec3(1.0, 0.64, 0.26) * 0.11 * prof;
                  }
                  vec3 sp = vLnOrigin + nA * 1.535 + nB * 0.2; sp.y = P.y;
                  float fl, gl;
                  lnLedEvents(sp, floor(sp.xz * 2.0 + 0.5), fl, gl);
                  float fwx2 = max(fwidth(xn), 1e-5);
                  float dx = abs(xn - 1.535);
                  float core = lnPxLine(dx / fwx2, max(0.04 / fwx2, 0.6));
                  float io = dot(-I, nA);
                  float o1 = 0.5 + 0.3 * io, o2 = 0.5 - 0.3 * io, wg = max(0.1, 1.5 * fwx2);
                  float gh = (exp(-pow((xn - 1.535 - o1) / wg, 2.0)) + exp(-pow((xn - 1.535 + o2) / wg, 2.0))) * 0.45 * lnNight2.z;
                  float halo = exp(-pow(dx / 0.6, 2.0)) * 0.18;
                  vec3 col = vec3(0.80, 0.88, 1.0) * fl + vec3(0.62, 0.86, 0.20) * gl + vec3(0.22, 0.40, 0.12) * lnNight2.y;
                  emit += col * (core + gh + halo) * lnNight.w;
                }
                outc = lnNightMap(outc) + emit;
              }
              outv = vec4(outc, 1.0);
            } else if (lnKind < 2.5) {
              outv = vec4(night ? lnNI * 0.75 : lnInk, 1.0);
            } else {
              // lamp heads: dark by day, warm glowing points at night
              outv = night ? vec4(1.0, 0.8, 0.5, 1.0) : vec4(lnInk, 1.0);
            }
            color = outv;
          }
        #endif`
      };
    }
  }

  const MATS = [];
  function vgMat(name, kind, tone, cat, unitH) {
    const m = new B.StandardMaterial(name, scene);
    m.diffuseColor = new B.Color3(1, 1, 1);
    m.specularColor = new B.Color3(0, 0, 0);
    m.emissiveColor = new B.Color3(0, 0, 0);
    m.ambientColor = new B.Color3(0, 0, 0);
    m.backFaceCulling = true;
    m.transparencyMode = B.Material.MATERIAL_OPAQUE;
    m.vgPlugin = new VgPlugin(m, kind, tone, cat, unitH);
    MATS.push(m);
    return m;
  }

  // ── Load the model (same manifest as the turntable) ───────────────────────
  status("Loading model…");
  const manifest = await (await fetch("models/manifest.json", { cache: "no-store" })).json();
  const ver = manifest.version;
  const meshes = [];
  const trellisXZ = [];                                  // trellis instance positions (tree placement)
  for (const part of manifest.parts) {
    status(`Loading ${part.replace(/_/g, " ")}…`);
    const info = await (await fetch(`models/${part}.json?v=${ver}`)).json();
    const res = await B.SceneLoader.ImportMeshAsync("", "models/", `${info.glb}?v=${ver}`, scene, null, ".glb");
    const buf = info.bin ? new Float32Array(await (await fetch(`models/${info.bin}?v=${ver}`)).arrayBuffer()) : null;
    for (const m of res.meshes) {
      if (!m.getTotalVertices || m.getTotalVertices() === 0) continue;
      if (m.name.startsWith("I|") && buf) {
        const def = info.defs[m.name.split("|")[1]];
        if (!def) continue;
        const arr = buf.subarray(def.start * 16, (def.start + def.count) * 16);
        m.thinInstanceSetBuffer("matrix", arr, 16, true);
        m.thinInstanceRefreshBoundingInfo(false);
        if (part === "trellis") for (let k = 0; k < def.count; k++) trellisXZ.push(arr[k * 16 + 12], arr[k * 16 + 14]);
      }
      m._part = part;
      m._mat = m.material ? m.material.name : "";
      meshes.push(m);
    }
  }
  const oldMats = new Set(meshes.map((m) => m.material).filter(Boolean));
  for (const m of meshes) { m.isPickable = false; m.freezeWorldMatrix(); m.doNotSyncBoundingInfo = true; }

  // ── Drawing materials ─────────────────────────────────────────────────────
  const D = (cat, tone) => vgMat("vg_" + cat + "_" + (tone || 0), 0, tone || 0, cat);
  const M = {
    glass: vgMat("vg_glass", 1), glassU35: vgMat("vg_glass_u35", 1, 0, 0, 3.5), glassU40: vgMat("vg_glass_u40", 1, 0, 0, 4.0),
    ink: vgMat("vg_ink", 2), lamp: vgMat("vg_lamp", 3),
    struct: D(C.STRUCT), structDark: D(C.STRUCT, 0.08), grass: D(C.GRASS), court: D(C.COURT), pave: D(C.PAVE), road: D(C.ROAD, 0.25),
    city: D(C.CITY, 0.08), trellis: D(C.TRELLIS, 0.12), water: D(C.WATER, 0.3), wall: D(C.WALL, 0.4),
    tree: D(C.TREE, 0.08), trunk: D(C.TRUNK, 0.15), person: D(C.PERSON, 0.2), stone: D(C.STONE)
  };
  const unitGlass = (m) => m.name.startsWith("I|FacadeUnit_4.0|") ? M.glassU40 : m.name.startsWith("I|FacadeUnit_") ? M.glassU35 : M.glass;
  function drawingMat(m) {
    const n = m.name, mat = m._mat;
    if (mat === "glass_green") return unitGlass(m);
    if (m._part === "trellis") return M.trellis;
    if (/X mullion|Z mullions/.test(n) || m._part === "columns") return M.ink;
    if (m._part === "facade_railings") return M.ink;
    if (/::led/.test(n) || /Y mullions/.test(n)) return M.struct;
    if (/context::lamps/.test(n)) return M.lamp;
    if (/context::(buildings|temple|barrier)/.test(n)) return M.city;
    if (/context::road/.test(n)) return M.road;
    if (/context::(lots|sidewalks)/.test(n)) return M.pave;
    if (/context::park/.test(n)) return M.grass;
    if (/context::water/.test(n)) return M.water;
    if (/SiteTOPO/.test(n)) return M.grass;
    if (/Courts/.test(n)) return M.court;
    if (/Site Plan::Building/.test(n)) return M.structDark;
    if (/Site Plan/.test(n)) return M.pave;
    if (mat === "paint_offwhite") return M.struct;
    if (["walnut_black", "tezontle_black"].includes(mat)) return M.wall;
    if (mat === "aluminum_dark") return M.ink;
    return M.struct;
  }
  for (const m of meshes) m.material = drawingMat(m);
  oldMats.forEach((mt) => mt.dispose(true, true));

  // ── Bounds ────────────────────────────────────────────────────────────────
  function boundsOf(list) {
    let min = new B.Vector3(Infinity, Infinity, Infinity), max = min.scale(-1);
    for (const m of list) {
      const bb = m.getBoundingInfo().boundingBox;
      min = B.Vector3.Minimize(min, bb.minimumWorld); max = B.Vector3.Maximize(max, bb.maximumWorld);
    }
    return { min, max, center: min.add(max).scale(0.5), size: max.subtract(min) };
  }
  const towers = meshes.filter((m) => m._part === "facade_units");
  const bldg = boundsOf(towers.length ? towers : meshes);
  const siteMeshes = meshes.filter((m) => m._part === "site");
  const ground = boundsOf(siteMeshes.length ? siteMeshes : meshes);
  G.center = [bldg.center.x, bldg.min.y, bldg.center.z, bldg.max.y];
  G.warmBox = [bldg.min.x, bldg.min.z, bldg.max.x, bldg.max.z];

  // ── Sun + cascaded shadows ────────────────────────────────────────────────
  const sunLight = new B.DirectionalLight("sun", new B.Vector3(0, -1, 0), scene);
  sunLight.diffuse = new B.Color3(1, 1, 1); sunLight.specular = new B.Color3(0, 0, 0); sunLight.intensity = 1;
  sunLight.position = bldg.center.add(new B.Vector3(0, 400, 0));
  const csm = new B.CascadedShadowGenerator(2048, sunLight);
  csm.numCascades = 4;
  csm.lambda = 0.82;
  csm.shadowMaxZ = 1600;
  csm.cascadeBlendPercentage = 0.06;
  csm.stabilizeCascades = false;
  csm.usePercentageCloserFiltering = true;
  csm.filteringQuality = B.ShadowGenerator.QUALITY_MEDIUM;
  csm.bias = 0.0008; csm.normalBias = 0.02;
  csm.depthClamp = true;
  const shadowCaster = (m) => { csm.addShadowCaster(m, false); m.receiveShadows = true; };
  for (const m of meshes) shadowCaster(m);

  function updateSun() {
    let el = 35, az = 160;
    if (window.solarPosition) { const p = window.solarPosition(G.date, G.minutes); el = p.elevation; az = p.azimuth; }
    G.sunEl = el; G.sunAz = az;
    const v = window.sunVector ? window.sunVector(az, Math.max(el, 2)) : new B.Vector3(0.4, 0.8, 0.4);
    G.sun.copyFrom(v.normalize());
    sunLight.direction = G.sun.scale(-1);
    // the LED radar starts where the sun goes down (as in the turntable)
    G.nt.theta0 = Math.atan2(G.sun.z, G.sun.x);
  }
  updateSun();

  // ── Entourage: trees on SiteTOPO, people and stones on Courts ─────────────
  function RNG(seed) {
    let s = (seed >>> 0) || 0x1234567;
    const r = () => { s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    r.range = (a, b) => a + (b - a) * r();
    r.int = (a, b) => a + Math.floor(r() * (b - a + 1));
    r.gauss = () => { let u = 0; while (u === 0) u = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(6.283185307 * r()); };
    return r;
  }
  const hf = (a, b, c) => { const x = Math.sin(a * 127.1 + b * 311.7 + (c || 0) * 74.7) * 43758.5453; return x - Math.floor(x); };
  function vnoise(x, y, s) {
    const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
    const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
    const a = hf(xi, yi, s), b = hf(xi + 1, yi, s), c = hf(xi, yi + 1, s), d = hf(xi + 1, yi + 1, s);
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  }
  const fbm = (x, y, s) => (vnoise(x, y, s) * 0.5 + vnoise(x * 2.03, y * 2.03, s + 7) * 0.25 + vnoise(x * 4.1, y * 4.1, s + 13) * 0.125) / 0.875;

  // the top faces (normal pointing up) of a set of meshes, for area-weighted sampling
  function topFaces(list, minNy) {
    const tris = []; let total = 0;
    for (const m of list) {
      const pos = m.getVerticesData(B.VertexBuffer.PositionKind), idx = m.getIndices();
      if (!pos || !idx) continue;
      const W = m.computeWorldMatrix(true);
      const v = (i) => B.Vector3.TransformCoordinates(new B.Vector3(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]), W);
      for (let t = 0; t < idx.length; t += 3) {
        const a = v(idx[t]), b = v(idx[t + 1]), c = v(idx[t + 2]);
        const n = B.Vector3.Cross(b.subtract(a), c.subtract(a));
        const area = n.length() / 2; if (area < 1e-4) continue;
        n.normalize(); if (n.y < 0) n.scaleInPlace(-1);
        if (n.y < minNy) continue;
        total += area; tris.push({ a, b, c, area, cum: total });
      }
    }
    const sample = (rng) => {
      const x = rng() * total; let lo = 0, hi = tris.length - 1;
      while (lo < hi) { const mid = (lo + hi) >> 1; if (tris[mid].cum < x) lo = mid + 1; else hi = mid; }
      const T = tris[lo]; let u = rng(), w = rng(); if (u + w > 1) { u = 1 - u; w = 1 - w; }
      return T.a.add(T.b.subtract(T.a).scale(u)).add(T.c.subtract(T.a).scale(w));
    };
    return { tris, total, sample };
  }
  const topoMeshes = siteMeshes.filter((m) => /SiteTOPO/.test(m.name));
  const courtMeshes = siteMeshes.filter((m) => /Courts/.test(m.name));
  const topo = topFaces(topoMeshes, 0.55), courts = topFaces(courtMeshes, 0.7);

  // something overhead (a floorplate, the core, a site building) → no tree / person here
  const overhead = siteMeshes.filter((m) => /floorplate|core|Site Plan::Building/.test(m.name));
  for (const m of overhead) m.isPickable = true;
  const coveredAbove = (p) => {
    const ray = new B.Ray(p.add(new B.Vector3(0, 0.3, 0)), new B.Vector3(0, 1, 0), 400);
    const hit = scene.pickWithRay(ray, (m) => overhead.includes(m), true);
    return hit && hit.hit;
  };
  // trellis cells (6 m grid in plan): trees stay out from under the trellis
  const trellisCells = new Set();
  for (let i = 0; i < trellisXZ.length; i += 2) trellisCells.add(Math.floor(trellisXZ[i] / 6) + "," + Math.floor(trellisXZ[i + 1] / 6));
  const underTrellis = (x, z) => { const cx = Math.floor(x / 6), cz = Math.floor(z / 6); for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) if (trellisCells.has((cx + a) + "," + (cz + b))) return true; return false; };

  // templates: lumpy canopies, tapered trunks, simple figures, faceted stones
  function lumpy(name, sub, amp, seed, flat) {
    const s = B.MeshBuilder.CreateIcoSphere(name, { radius: 1, subdivisions: sub, flat: false }, scene);
    const pos = s.getVerticesData(B.VertexBuffer.PositionKind);
    for (let i = 0; i < pos.length; i += 3) {
      const x = pos[i], y = pos[i + 1], z = pos[i + 2];
      const k = 1 + amp * (vnoise(x * 1.7 + 3, z * 1.7 + y * 1.3, seed) - 0.5) * 2;
      pos[i] = x * k; pos[i + 1] = y * k * (flat || 1); pos[i + 2] = z * k;
    }
    s.updateVerticesData(B.VertexBuffer.PositionKind, pos);
    const nr = []; B.VertexData.ComputeNormals(pos, s.getIndices(), nr); s.updateVerticesData(B.VertexBuffer.NormalKind, nr);
    return s;
  }
  let ENT = [];
  function clearEntourage() { for (const m of ENT) { csm.removeShadowCaster(m); m.dispose(); } ENT = []; }
  function makeInst(tpl, mats, material) {
    tpl.material = material; tpl.isPickable = false;
    if (mats.length) { const buf = new Float32Array(mats.length * 16); mats.forEach((mt, i) => mt.copyToArray(buf, i * 16)); tpl.thinInstanceSetBuffer("matrix", buf, 16, true); tpl.thinInstanceRefreshBoundingInfo(false); }
    else tpl.setEnabled(false);
    tpl._part = "entourage"; shadowCaster(tpl); ENT.push(tpl);
    return tpl;
  }
  const Q = (yaw) => B.Quaternion.RotationAxis(B.Axis.Y, yaw);
  const compose = (sx, sy, sz, yaw, p) => B.Matrix.Compose(new B.Vector3(sx, sy, sz), Q(yaw), p);
  function buildEntourage() {
    clearEntourage();
    const rng = RNG(G.seed);
    // trees: groves where the noise is high (as in Axon Mapping), 4.2 m apart at least
    const trunkM = [], canopy = [[], [], []];
    const placed = [];
    const nTrees = Math.round(Math.min(900, G.trees * topo.total / 260));
    for (let tries = 0; tries < nTrees * 30 && placed.length < nTrees; tries++) {
      const p = topo.sample(rng);
      if (fbm(p.x * 0.022, p.z * 0.022, G.seed % 97) < 0.42 + 0.18 * rng()) continue;
      if (placed.some((q) => (q.x - p.x) ** 2 + (q.z - p.z) ** 2 < 4.2 * 4.2)) continue;
      if (underTrellis(p.x, p.z) || coveredAbove(p)) continue;
      placed.push(p);
      const H = rng.range(8, 19), crown = H * rng.range(0.24, 0.34), tr = rng.range(0.14, 0.3), yaw = rng() * 6.283;
      trunkM.push(compose(tr, H * 0.62, tr, yaw, p.add(new B.Vector3(0, -0.3, 0))));
      const nl = rng.int(2, 4);
      for (let k = 0; k < nl; k++) {
        const a = rng() * 6.283, rr = crown * rng.range(0, 0.55);
        const c = p.add(new B.Vector3(Math.cos(a) * rr, H * rng.range(0.58, 0.8), Math.sin(a) * rr));
        const s = crown * rng.range(0.6, 1.0);
        canopy[k % 3].push(compose(s, s * rng.range(0.7, 0.95), s, rng() * 6.283, c));
      }
    }
    const trunkTpl = B.MeshBuilder.CreateCylinder("ent_trunk", { height: 1, diameterTop: 0.55, diameterBottom: 1, tessellation: 7 }, scene);
    trunkTpl.bakeTransformIntoVertices(B.Matrix.Translation(0, 0.5, 0));
    makeInst(trunkTpl, trunkM, M.trunk);
    canopy.forEach((list, k) => makeInst(lumpy("ent_canopy" + k, 2, 0.22, 11 + k * 7), list, M.tree));

    // people: small groups on the Courts
    const people = [];
    const nGroups = Math.round(G.people * 28);
    for (let gi = 0; gi < nGroups; gi++) {
      let p = null;
      for (let t = 0; t < 20 && !p; t++) { const q = courts.sample(rng); if (!coveredAbove(q)) p = q; }
      if (!p) continue;
      const n = rng() < 0.45 ? 1 : rng.int(2, 4);
      for (let k = 0; k < n; k++) {
        const a = rng() * 6.283, r = k === 0 ? 0 : rng.range(0.6, 1.6);
        const q = p.add(new B.Vector3(Math.cos(a) * r, 0, Math.sin(a) * r));
        const h = rng.range(0.94, 1.1);
        people.push(compose(h, h, h, rng() * 6.283, q));
      }
    }
    const body = B.MeshBuilder.CreateCylinder("pb", { height: 1.38, diameterTop: 0.36, diameterBottom: 0.3, tessellation: 8 }, scene);
    body.bakeTransformIntoVertices(B.Matrix.Translation(0, 0.69, 0));
    const head = B.MeshBuilder.CreateSphere("ph", { diameter: 0.25, segments: 6 }, scene);
    head.bakeTransformIntoVertices(B.Matrix.Translation(0, 1.55, 0));
    const personTpl = B.Mesh.MergeMeshes([body, head], true, true);
    personTpl.name = "ent_person";
    makeInst(personTpl, people, M.person);

    // stones: clusters of large rocks on the Courts, half sunk in
    const stones = [[], [], []];
    const nClusters = Math.round(G.stones * 14);
    for (let ci = 0; ci < nClusters; ci++) {
      let p = null;
      for (let t = 0; t < 20 && !p; t++) { const q = courts.sample(rng); if (!coveredAbove(q)) p = q; }
      if (!p) continue;
      const n = rng.int(1, 5);
      for (let k = 0; k < n; k++) {
        const a = rng() * 6.283, r = k === 0 ? 0 : rng.range(1.2, 3.5), s = rng.range(0.5, 1.6);
        const q = p.add(new B.Vector3(Math.cos(a) * r, -s * 0.25, Math.sin(a) * r));
        stones[k % 3].push(compose(s * rng.range(0.9, 1.4), s * rng.range(0.55, 0.85), s, rng() * 6.283, q));
      }
    }
    stones.forEach((list, k) => makeInst(lumpy("ent_stone" + k, 1, 0.35, 41 + k * 5, 1), list, M.stone));
    const np = people.length, ns = stones.reduce((a, l) => a + l.length, 0);
    $("entInfo").textContent = `${placed.length} trees · ${np} people · ${ns} stones · seed ${G.seed}`;
  }
  status("Placing trees, people and stones…");
  buildEntourage();

  // ── Reflection probe (as in the turntable), now with the generated trees ──
  status("Capturing reflections…");
  const probePos = new B.Vector3(bldg.center.x, bldg.min.y + bldg.size.y * 0.35, bldg.center.z);
  const FACES = [[[1, 0, 0], [0, 1, 0]], [[-1, 0, 0], [0, 1, 0]], [[0, 1, 0], [0, 0, -1]], [[0, -1, 0], [0, 0, 1]], [[0, 0, 1], [0, 1, 0]], [[0, 0, -1], [0, 1, 0]]];
  const probeProj = B.Matrix.PerspectiveFovRH(Math.PI / 2, 1, 0.5, 4000);
  const faceRTs = FACES.map(([f, u], i) => {
    const c = new B.UniversalCamera("probeCam" + i, probePos.clone(), scene);
    c.upVector = new B.Vector3(...u); c.setTarget(probePos.add(new B.Vector3(...f)));
    c.minZ = 0.5; c.maxZ = 4000; c.freezeProjectionMatrix(probeProj);
    const rt = new B.RenderTargetTexture("probeFace" + i, 1024, scene, false);
    rt.wrapU = rt.wrapV = B.Texture.CLAMP_ADDRESSMODE; rt._cam = c;
    return rt;
  });
  const PM = {
    building: vgMat("pr_building", 10, 0.86, 3), road: vgMat("pr_road", 11, 0.32, 4), lots: vgMat("pr_lots", 11, 0.72, 0),
    sidewalk: vgMat("pr_sidewalk", 11, 0.82, 0), park: vgMat("pr_park", 11, 0.5, 1), water: vgMat("pr_water", 11, 0.22, 2),
    dark: vgMat("pr_dark", 11, 0.3, 5), grass: vgMat("pr_grass", 11, 0.55, 1), light: vgMat("pr_light", 11, 0.8, 0), mid: vgMat("pr_mid", 11, 0.62, 0),
    tree: vgMat("pr_tree", 11, 0.42, 1)
  };
  const ownTower = (m) => ["facade_units", "facade_overhangs", "facade_railings", "columns"].includes(m._part) || /floorplate|core|Site Plan::Building/.test(m.name);
  const probeMat = (m) => {
    const n = m.name;
    if (/^ent_(canopy|trunk)/.test(n)) return PM.tree;
    if (/^ent_stone/.test(n)) return PM.light;
    if (/^ent_person/.test(n)) return PM.dark;
    if (/context::(buildings|temple)/.test(n)) return PM.building;
    if (/context::road/.test(n)) return PM.road;
    if (/context::lots/.test(n)) return PM.lots;
    if (/context::sidewalks/.test(n)) return PM.sidewalk;
    if (/context::park/.test(n)) return PM.park;
    if (/context::water/.test(n)) return PM.water;
    if (/context::/.test(n)) return PM.dark;
    if (m._mat === "grass") return PM.grass;
    if (["concrete", "gravel_pea"].includes(m._mat)) return PM.light;
    if (["aluminum_dark", "walnut_black", "tezontle_black"].includes(m._mat)) return PM.dark;
    return PM.mid;
  };
  G.faces = faceRTs;
  G.probePos.copyFrom(probePos);
  G.boxMin.set(probePos.x - 420, ground.min.y - 0.3, probePos.z - 420);
  G.boxMax.set(probePos.x + 420, 420, probePos.z + 420);

  // ── Camera: own fly controller (position, yaw, pitch) ─────────────────────
  const cam = new B.UniversalCamera("cam", new B.Vector3(0, 50, 0), scene);
  cam.inputs.clear();
  cam.minZ = 0.4; cam.maxZ = 4000;
  scene.activeCamera = cam;
  const V = { pos: bldg.center.add(new B.Vector3(170, 120, 230)), yaw: 0, pitch: -0.3, focal: 28, straight: true, speed: 12 };
  // look at the towers to start
  { const d = bldg.center.add(new B.Vector3(0, 40, 0)).subtract(V.pos); V.yaw = Math.atan2(d.x, d.z); V.pitch = Math.atan2(d.y, Math.hypot(d.x, d.z)); }
  const dirOf = (yaw, pitch) => new B.Vector3(Math.cos(pitch) * Math.sin(yaw), Math.sin(pitch), Math.cos(pitch) * Math.cos(yaw));
  const fovV = () => { const fh = 2 * Math.atan(18 / V.focal); return 2 * Math.atan(Math.tan(fh / 2) * 3 / 4); };
  let tile = null;                                          // set while rendering one piece of a still
  function applyCamera() {
    const pitch = Math.max(-1.53, Math.min(1.53, V.pitch));
    const lookPitch = V.straight ? 0 : pitch;
    cam.position.copyFrom(V.pos);
    cam.setTarget(V.pos.add(dirOf(V.yaw, lookPitch)));
    const fv = fovV();
    cam.fov = fv;
    const P = B.Matrix.PerspectiveFovRH(fv, 4 / 3, cam.minZ, cam.maxZ);
    // lens shift: keep verticals vertical, slide the frame up or down instead of tilting
    let sy = 0;
    if (V.straight) sy = -Math.tan(Math.max(-1.2, Math.min(1.2, pitch))) / Math.tan(fv / 2);
    const T = B.Matrix.Identity();
    T.setRowFromFloats(3, 0, sy, 0, 1);
    let PT = P.multiply(T);
    if (tile) PT = PT.multiply(tile.m);
    cam.freezeProjectionMatrix(PT);
    G.cam.copyFrom(V.pos);
  }

  // input
  const keys = new Set();
  canvas.addEventListener("keydown", (e) => { keys.add(e.code); if (/^(Arrow|Space)/.test(e.code)) e.preventDefault(); });
  canvas.addEventListener("keyup", (e) => keys.delete(e.code));
  canvas.addEventListener("blur", () => keys.clear());
  let drag = null;
  canvas.addEventListener("pointerdown", (e) => { canvas.focus(); canvas.setPointerCapture(e.pointerId); drag = { x: e.clientX, y: e.clientY, b: e.button }; canvas.classList.add("drag"); });
  canvas.addEventListener("pointermove", (e) => {
    if (!drag) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y; drag.x = e.clientX; drag.y = e.clientY;
    const k = 0.0032 * (V.focal / 28) ** -0.5 * 0.9;
    if (drag.b === 2 || e.shiftKey && drag.b === 0) {
      // slide: move sideways / up
      const fwd = dirOf(V.yaw, 0), right = B.Vector3.Cross(fwd, B.Axis.Y).normalize();
      const s = V.speed * 0.02;
      V.pos.addInPlace(right.scale(-dx * s)).addInPlace(new B.Vector3(0, dy * s, 0));
    } else {
      V.yaw -= dx * k; V.pitch = Math.max(-1.53, Math.min(1.53, V.pitch - dy * k));
    }
    viewChanged();
  });
  const endDrag = () => { drag = null; canvas.classList.remove("drag"); };
  canvas.addEventListener("pointerup", endDrag); canvas.addEventListener("pointercancel", endDrag);
  canvas.addEventListener("contextmenu", (e) => e.preventDefault());
  canvas.addEventListener("wheel", (e) => {
    e.preventDefault();
    V.pos.addInPlace(dirOf(V.yaw, V.pitch).scale(-e.deltaY * 0.01 * V.speed));
    viewChanged();
  }, { passive: false });
  let lastMove = 0;
  function viewChanged() { lastMove = performance.now(); }
  function moveByKeys(dt) {
    if (!keys.size) return;
    const fast = keys.has("ShiftLeft") || keys.has("ShiftRight") ? 4 : 1;
    const s = V.speed * fast * dt;
    const fwd = dirOf(V.yaw, V.pitch), right = B.Vector3.Cross(dirOf(V.yaw, 0), B.Axis.Y).normalize();
    const mv = B.Vector3.Zero();
    if (keys.has("KeyW") || keys.has("ArrowUp")) mv.addInPlace(fwd);
    if (keys.has("KeyS") || keys.has("ArrowDown")) mv.subtractInPlace(fwd);
    if (keys.has("KeyD") || keys.has("ArrowRight")) mv.addInPlace(right);
    if (keys.has("KeyA") || keys.has("ArrowLeft")) mv.subtractInPlace(right);
    if (keys.has("KeyE")) mv.y += 1;
    if (keys.has("KeyQ")) mv.y -= 1;
    if (mv.lengthSquared() > 0) { V.pos.addInPlace(mv.normalize().scale(s)); viewChanged(); }
  }

  // ── Geometry buffer: depth, normals, world position for the ASCII stage ──
  let gbr = scene.enableGeometryBufferRenderer();
  gbr.enablePosition = true;
  const T = B.GeometryBufferRenderer;
  const gtex = (type) => gbr.getGBuffer().textures[gbr.getTextureIndex(type)];

  // ── ASCII stage ───────────────────────────────────────────────────────────
  B.Effect.ShadersStore["vgAsciiFragmentShader"] = `
    precision highp float;
    varying vec2 vUV;
    uniform sampler2D textureSampler;   // scene: data (a≈0.5) · finished colour (a=1) · sky (a=0)
    uniform sampler2D vgPos; uniform sampler2D vgAtlas; uniform sampler2D vgPal;
    uniform vec4 vgCell;   // x cell px · y half line width px · z design-px scale · w night
    uniform vec4 vgTile;   // xy origin of this piece in the full picture (px, bottom-left) · zw render size
    uniform vec4 vgFx;     // x sky field · y field over the drawing · z shadow lines · w warm accents
    uniform vec4 vgFx2;    // x grass strokes · y mark density · z atlas lod bias · w spare
    uniform vec3 vgPaperN;
    uniform mat4 vgVP;
    ${rampLenGLSL}
    float hsh(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
    float hsh3(vec3 p) { return fract(sin(dot(p, vec3(12.9898, 78.233, 37.719))) * 43758.5453); }
    float vn(vec2 p) { vec2 i = floor(p), f = p - i; f = f * f * (3.0 - 2.0 * f);
      return mix(mix(hsh(i), hsh(i + vec2(1.0, 0.0)), f.x), mix(hsh(i + vec2(0.0, 1.0)), hsh(i + vec2(1.0, 1.0)), f.x), f.y); }
    float fbm(vec2 p) { return (vn(p) * 0.5 + vn(p * 2.03 + 7.0) * 0.25 + vn(p * 4.1 + 13.0) * 0.125) / 0.875; }
    float seg(vec2 p, vec2 a, vec2 b) { vec2 pa = p - a, ba = b - a; float h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-6), 0.0, 1.0); return length(pa - ba * h); }
    float pxl(float d, float w) { return 1.0 - smoothstep(w - 0.5, w + 0.5, d); }
    vec3 pal(float row, float col) { return texture2D(vgPal, vec2((col + 0.5) / 8.0, (row + 0.5) / 17.0)).rgb; }
    bool isData(vec4 v) { return v.a > 0.25 && v.a < 0.75; }
    vec2 cellUV(vec2 cell, float cs) { return ((cell + 0.5) * cs - vgTile.xy) / vgTile.zw; }
    // colour of a mark: category, tone (light · middle · dark), in sun or in shadow
    vec3 markCol(float cat, float tone, float sunv, float night, float warm, float h) {
      float fam = tone < 0.4 ? 0.0 : tone < 0.7 ? 1.0 : 2.0;
      if (night < 0.5 && sunv < 0.5) fam += 3.0;
      vec3 c = pal(cat, fam);
      if (vgFx.w > 0.0 && h < vgFx.w * 0.035 && fam < 1.5) c = pal(16.0, floor(fract(h * 97.31) * 8.0));
      if (night > 0.5) {
        float L = dot(c, vec3(0.299, 0.587, 0.114));
        c = mix(vec3(L), c, 0.75) * 0.55 + vec3(0.02);
        c = mix(c, vec3(1.0, 0.66, 0.3) * 0.85, clamp(warm, 0.0, 1.0) * 0.8);
      }
      return c;
    }
    // the Agnes Martin field: ruled vertical hairlines, irregularly spaced, in long dashes
    float field(vec2 fp, float cs) {
      float colW = cs * 1.6;
      float ci = floor(fp.x / colW);
      float on = step(hsh(vec2(ci, 1.0)), 0.62);
      float xl = (ci + 0.25 + 0.5 * hsh(vec2(ci, 2.0))) * colW;
      float L = cs * mix(14.0, 60.0, hsh(vec2(ci, 3.0)));
      float k = floor((fp.y + hsh(vec2(ci, 4.0)) * L) / L);
      float gap = step(0.16, hsh(vec2(ci, k)));
      return on * gap * pxl(abs(fp.x - xl), max(vgCell.y * 0.7, 0.5));
    }
    void main(void) {
      vec4 here = texture2D(textureSampler, vUV);
      float night = vgCell.w;
      vec3 paper = night > 0.5 ? vgPaperN : vec3(1.0);
      if (here.a > 0.75) { gl_FragColor = vec4(here.rgb, 1.0); return; }
      float cs = vgCell.x, w = max(vgCell.y, 0.5);
      vec2 fp = gl_FragCoord.xy + vgTile.xy;
      vec2 cell = floor(fp / cs), g = fp / cs - cell;
      if (!isData(here)) {
        // ── sky ──
        vec3 c = paper;
        if (night < 0.5) {
          c = mix(c, vec3(0.64, 0.63, 0.60), field(fp, cs) * vgFx.x * 0.75);
        } else {
          float h = hsh(cell + 17.0);
          if (h < 0.018) { float r = mix(0.6, 1.4, hsh(cell + 3.0)) * vgCell.z; c += vec3(0.75, 0.8, 0.85) * (0.35 + 0.65 * hsh(cell + 9.0)) * pxl(length((g - 0.5) * cs), r); }
          c = mix(c, vec3(0.16, 0.17, 0.2), field(fp, cs) * vgFx.x * 0.35);
        }
        gl_FragColor = vec4(c, 1.0); return;
      }
      // ── data surface ──
      vec4 cv = texture2D(textureSampler, cellUV(cell, cs));
      if (!isData(cv)) cv = here;
      float cat = floor(cv.g * 16.0);
      float tone = clamp(cv.r * vgFx2.y, 0.0, 1.0);
      float sunv = night > 0.5 ? 1.0 : cv.b;
      float warm = night > 0.5 ? cv.b : 0.0;
      float h = hsh(cell);
      vec3 col = paper; float ink = 0.0;
      // shade on the paper itself (day): a light wash where the sun doesn't reach
      if (night < 0.5) col = mix(col, vec3(0.925, 0.92, 0.91), (1.0 - sunv) * vgFx.z * 0.55);
      else col = paper + vec3(0.09, 0.05, 0.02) * warm;
      if (abs(cat - 1.0) < 0.5) {
        // ── grass: short strokes lying along a flowing direction field (Axon Mapping's marsh) ──
        vec3 sc = col; float best = 0.0;
        for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
          vec2 cn = cell + vec2(float(i), float(j));
          vec2 uvn = cellUV(cn, cs);
          vec4 d = texture2D(textureSampler, uvn);
          if (!isData(d) || abs(floor(d.g * 16.0) - 1.0) > 0.5) continue;
          float hn = hsh(cn), dt = clamp(d.r * vgFx2.y, 0.0, 1.0);
          float dens = (0.28 + 0.72 * dt) * vgFx2.x * (night > 0.5 ? 0.8 : 1.0) + 0.25 * (1.0 - (night > 0.5 ? 1.0 : d.b)) * vgFx2.x;
          if (hn > dens) continue;
          vec3 Pw = texture2D(vgPos, uvn).xyz;
          float a = fbm(Pw.xz * 0.012) * 5.5 + 0.6 + (hsh(cn + 5.0) - 0.5) * 0.7;
          vec4 c0 = vgVP * vec4(Pw, 1.0), c1 = vgVP * vec4(Pw + vec3(cos(a), 0.0, sin(a)) * 0.6, 1.0);
          vec2 dd = (c1.xy / c1.w - c0.xy / c0.w) * vgTile.zw;
          vec2 dir = length(dd) > 1e-3 ? normalize(dd) : vec2(0.0, 1.0);
          vec2 ctr = (cn + 0.5 + (vec2(hsh(cn + 1.0), hsh(cn + 2.0)) - 0.5) * 0.7) * cs;
          float L = cs * (0.45 + 0.4 * hsh(cn + 3.0));
          float cov = pxl(seg(fp, ctr - dir * L, ctr + dir * L), w);
          if (hsh(cn + 4.0) < 0.05) cov = max(cov, pxl(length(fp - ctr - dir * L), w * 1.3));
          if (cov > best) { best = cov; sc = markCol(1.0, dt, night > 0.5 ? 1.0 : d.b, night, night > 0.5 ? d.b : 0.0, hn); }
        }
        col = mix(col, sc, best); ink = best;
      } else {
        // ── characters: one per cell, picked from this category's ramp by tone ──
        float n = vgRampN(cat);
        float idx = clamp(floor(tone * n + (h - 0.5) * 0.6), 0.0, n - 1.0);
        float lod = max(log2(64.0 / max(cs / vgCell.z * vgCell.z, 1.0)) + vgFx2.z, 0.0);
        vec2 auv = (vec2(idx, cat) + vec2(g.x, 1.0 - g.y)) / 16.0;
        auv.y = 1.0 - auv.y;
        float a = textureLod(vgAtlas, auv, lod).a;
        a = smoothstep(0.25, 0.75, a);
        vec3 mc = markCol(cat, tone, sunv, night, warm, h);
        // people: a few in warm colours
        if (abs(cat - 10.0) < 0.5) { vec3 Pw = texture2D(vgPos, vUV).xyz; float hp = hsh3(floor(Pw * 0.7)); if (hp < 0.35) mc = pal(16.0, floor(hp * 22.0)); }
        col = mix(col, mc, a); ink = a;
      }
      // shadow lines (day): vertical charcoal hairlines where the sun doesn't reach
      if (night < 0.5 && vgFx.z > 0.0) {
        float sp = cs * 0.5;
        float ln = pxl(abs(fract(fp.x / sp) - 0.5) * sp, w * 0.6) * (1.0 - sunv) * vgFx.z * 0.55;
        col = mix(col, vec3(0.353, 0.345, 0.333), clamp(ln, 0.0, 1.0));
      }
      // the field continues faintly over everything (day)
      if (night < 0.5) col = mix(col, vec3(0.64, 0.63, 0.60), field(fp, cs) * vgFx.y);
      gl_FragColor = vec4(col, 1.0);
    }`;
  const ascii = new B.PostProcess("vgAscii", "vgAscii", ["vgCell", "vgTile", "vgFx", "vgFx2", "vgPaperN", "vgVP"], ["vgPos", "vgAtlas", "vgPal"],
    1.0, cam, B.Texture.NEAREST_SAMPLINGMODE, engine);
  ascii.samples = 1;
  ascii.onApply = (eff) => {
    const S = pxScale();
    eff.setFloat4("vgCell", G.cell * S, 0.5 * G.weight * S, S, G.night ? 1 : 0);
    const tx = tile ? tile.ox : 0, ty = tile ? tile.oy : 0;
    eff.setFloat4("vgTile", tx, ty, ascii.width, ascii.height);
    eff.setFloat4("vgFx", G.field, G.fieldOver, G.night ? 0 : G.shadowLines, G.accents);
    eff.setFloat4("vgFx2", G.grass, G.density, 0, 0);
    eff.setFloat3("vgPaperN", NIGHT_PAPER[0], NIGHT_PAPER[1], NIGHT_PAPER[2]);
    eff.setMatrix("vgVP", cam.getTransformationMatrix());
    eff.setTexture("vgPos", gtex(T.POSITION_TEXTURE_TYPE));
    eff.setTexture("vgAtlas", atlas);
    eff.setTexture("vgPal", catPalTex);
  };

  // ── Outlines: depth + normal edges (depth in 1/z, so flat faces stay clean in perspective) ──
  B.Effect.ShadersStore["vgEdgesFragmentShader"] = `
    precision highp float;
    varying vec2 vUV;
    uniform sampler2D textureSampler; uniform sampler2D vgDepth; uniform sampler2D vgNormal;
    uniform vec2 vgTexel; uniform vec4 vgEdge; uniform vec3 vgInk;
    float dep(vec2 uv) { float d = abs(texture2D(vgDepth, uv).r); return d > 1e6 ? 0.0 : d; }   // sky reads as 0
    float inv(float d) { return d > 1e-4 ? 1.0 / d : 0.0; }
    vec4 nrm(vec2 uv) {
      vec3 n = texture2D(vgNormal, uv).xyz;
      if (vgEdge.w > 0.5) n = n * 2.0 - 1.0;
      float l = length(n);
      return vec4(n / max(l, 1e-6), step(0.5, l));
    }
    void main() {
      vec3 c = texture2D(textureSampler, vUV).rgb;
      if (vgEdge.x <= 0.0) { gl_FragColor = vec4(c, 1.0); return; }
      vec2 o = vgTexel * vgEdge.x;
      float dc = dep(vUV);
      float il = inv(dep(vUV - vec2(o.x, 0.0))), ir = inv(dep(vUV + vec2(o.x, 0.0)));
      float id = inv(dep(vUV - vec2(0.0, o.y))), iu = inv(dep(vUV + vec2(0.0, o.y)));
      float ic = inv(dc);
      // second difference of 1/z is zero on any plane; × z² gives the depth step in metres
      float lap = max(abs(il + ir - 2.0 * ic), abs(iu + id - 2.0 * ic)) * dc * dc;
      float sky = step(dc, 1e-4) + step(min(min(dep(vUV - vec2(o.x, 0.0)), dep(vUV + vec2(o.x, 0.0))), min(dep(vUV - vec2(0.0, o.y)), dep(vUV + vec2(0.0, o.y)))), 1e-4);
      float th = vgEdge.y * (1.0 + dc / 40.0);
      float e = smoothstep(th, th * 2.0, lap);
      if (sky > 0.5 && sky < 1.5) e = 1.0;          // silhouette against the sky
      if (sky > 1.5) e = 0.0;
      vec4 nc = nrm(vUV);
      vec4 n1 = nrm(vUV - vec2(o.x, 0.0)), n2 = nrm(vUV + vec2(o.x, 0.0));
      vec4 n3 = nrm(vUV - vec2(0.0, o.y)), n4 = nrm(vUV + vec2(0.0, o.y));
      float m = min(min(dot(nc.xyz, n1.xyz), dot(nc.xyz, n2.xyz)), min(dot(nc.xyz, n3.xyz), dot(nc.xyz, n4.xyz)));
      float valid = nc.w * n1.w * n2.w * n3.w * n4.w;
      e = max(e, valid * (1.0 - smoothstep(vgEdge.z - 0.06, vgEdge.z + 0.06, m)));
      gl_FragColor = vec4(mix(c, vgInk, e), 1.0);
    }`;
  const E = { depthTh: 0.5, normalCos: Math.cos(B.Tools.ToRadians(70)) };
  const edges = new B.PostProcess("vgEdges", "vgEdges", ["vgTexel", "vgEdge", "vgInk"], ["vgDepth", "vgNormal"], 1.0, cam, B.Texture.BILINEAR_SAMPLINGMODE, engine);
  edges.onApply = (eff) => {
    eff.setFloat2("vgTexel", 1 / edges.width, 1 / edges.height);
    eff.setFloat4("vgEdge", G.edge * pxScale() * 0.5, E.depthTh, E.normalCos, gbr.normalsAreUnsigned ? 1 : 0);
    const ink = G.night ? NIGHT_INK.map((v) => v * 0.7) : INK;
    eff.setFloat3("vgInk", ink[0], ink[1], ink[2]);
    eff.setTexture("vgDepth", gtex(T.DEPTH_TEXTURE_TYPE));
    eff.setTexture("vgNormal", gtex(T.NORMAL_TEXTURE_TYPE));
  };

  // ── Bloom (night only) ────────────────────────────────────────────────────
  B.Effect.ShadersStore["vgBrightFragmentShader"] = `
    precision highp float; varying vec2 vUV; uniform sampler2D textureSampler; uniform float vgTh;
    void main() { vec3 c = texture2D(textureSampler, vUV).rgb; float l = max(max(c.r, c.g), c.b); gl_FragColor = vec4(c * smoothstep(vgTh, vgTh + 0.25, l), 1.0); }`;
  B.Effect.ShadersStore["vgBloomFragmentShader"] = `
    precision highp float; varying vec2 vUV; uniform sampler2D textureSampler; uniform sampler2D vgBase; uniform float vgAmt;
    void main() { gl_FragColor = vec4(texture2D(vgBase, vUV).rgb + texture2D(textureSampler, vUV).rgb * vgAmt, 1.0); }`;
  let bloom = null;
  function setBloom(on) {
    if (on && !bloom) {
      const bright = new B.PostProcess("vgBright", "vgBright", ["vgTh"], null, 0.5, cam, B.Texture.BILINEAR_SAMPLINGMODE, engine);
      bright.onApply = (e) => e.setFloat("vgTh", 0.3);
      const bh = new B.BlurPostProcess("vgBlurH", new B.Vector2(1, 0), 24, 0.25, cam, B.Texture.BILINEAR_SAMPLINGMODE, engine);
      const bv = new B.BlurPostProcess("vgBlurV", new B.Vector2(0, 1), 24, 0.25, cam, B.Texture.BILINEAR_SAMPLINGMODE, engine);
      const comb = new B.PostProcess("vgBloom", "vgBloom", ["vgAmt"], ["vgBase"], 1.0, cam, B.Texture.BILINEAR_SAMPLINGMODE, engine);
      comb.onApply = (e) => { e.setTextureFromPostProcessOutput("vgBase", edges); e.setFloat("vgAmt", G.nt.bloom * 1.4); };
      bloom = { list: [bright, bh, bv, comb], bh, bv, k: 0 };
    } else if (bloom) {
      for (const pp of bloom.list) cam.detachPostProcess(pp);
      if (on) for (const pp of bloom.list) cam.attachPostProcess(pp);
    }
  }
  function fitBloom(fullH) {
    if (!bloom) return;
    const k = Math.max(8, Math.round(24 * fullH / 900));
    if (k !== bloom.k) { bloom.bh.kernel = k; bloom.bv.kernel = k; bloom.k = k; }
  }

  // ── Probe capture (after the camera exists) ───────────────────────────────
  async function captureProbe() {
    const saved = [];
    for (const m of scene.meshes) {
      if (!m.material || !m.getTotalVertices || !m.getTotalVertices()) continue;
      saved.push([m, m.material, m.isEnabled()]);
      if (ownTower(m)) m.setEnabled(false); else m.material = probeMat(m);
    }
    const prev = scene.activeCamera;
    for (const rt of faceRTs) {
      rt._cam.outputRenderTarget = rt;
      scene.activeCamera = rt._cam;
      await scene.whenReadyAsync();
      for (let k = 0; k < 2; k++) scene.render();
      rt._cam.outputRenderTarget = null;
    }
    for (const [m, mat, en] of saved) { m.material = mat; m.setEnabled(en); }
    scene.activeCamera = prev;
  }
  applyCamera();
  await captureProbe();

  // ── Canvas: always 4:3, as big as the window allows ──────────────────────
  function fitCanvas() {
    const W = window.innerWidth - 16, H = window.innerHeight - 16;
    let w = W, h = W * 3 / 4; if (h > H) { h = H; w = H * 4 / 3; }
    canvas.style.width = Math.floor(w) + "px"; canvas.style.height = Math.floor(h) + "px";
    engine.setHardwareScalingLevel(1 / pxScale());
    engine.resize();
  }
  fitCanvas();
  window.addEventListener("resize", () => { if (!offline) fitCanvas(); });

  // ── Day / night ───────────────────────────────────────────────────────────
  function setNight(on) {
    G.night = on;
    $("dayBtn").classList.toggle("on", !on); $("nightBtn").classList.toggle("on", on);
    $("dayOnly").style.display = on ? "none" : ""; $("nightOnly").style.display = on ? "" : "none";
    canvas.style.background = on ? "#05060a" : "#fff";
    sunLight.setEnabled(!on);
    csm.getShadowMap().refreshRate = on ? 0 : 1;
    scene.clearColor.set(on ? NIGHT_PAPER[0] : 1, on ? NIGHT_PAPER[1] : 1, on ? NIGHT_PAPER[2] : 1, 0);
    setBloom(on);
  }

  // ── Render loop ───────────────────────────────────────────────────────────
  let offline = false, lastT = performance.now();
  scene.onBeforeRenderObservable.add(() => {
    const now = performance.now(), dt = Math.min(0.1, (now - lastT) / 1000); lastT = now;
    if (!offline) moveByKeys(dt);
    applyCamera();
    if (!offline) fitBloom(engine.getRenderHeight());
  });

  // ── Saved views ───────────────────────────────────────────────────────────
  const VIEWS_KEY = "plundertectonics_vignette_views";
  const SLOT_NAMES = ["Aerial · shadows", "Street · across the road", "Trellis · looking up"];
  let VIEWS = {};
  try { VIEWS = JSON.parse(localStorage.getItem(VIEWS_KEY) || "{}") || {}; } catch (e) { VIEWS = {}; }
  const snap = () => ({ pos: V.pos.asArray().map((v) => +v.toFixed(3)), yaw: +V.yaw.toFixed(5), pitch: +V.pitch.toFixed(5), focal: V.focal, straight: V.straight,
    night: G.night, date: G.date, minutes: G.minutes, ledT: G.nt.S });
  function goView(v) {
    V.pos = B.Vector3.FromArray(v.pos); V.yaw = v.yaw; V.pitch = v.pitch; V.focal = v.focal; V.straight = v.straight;
    $("focal").value = V.focal; $("focal").dispatchEvent(new Event("input"));
    $("straight").checked = V.straight;
    if (v.date) { G.date = v.date; $("date").value = v.date; }
    if (v.minutes !== undefined) { $("time").value = v.minutes; $("time").dispatchEvent(new Event("input")); }
    if (v.ledT !== undefined) { $("ledT").value = v.ledT; $("ledT").dispatchEvent(new Event("input")); }
    setNight(!!v.night);
    updateSun(); viewChanged();
  }
  let currentView = SLOT_NAMES[0];
  function buildSlots() {
    const box = $("slots"); box.innerHTML = "";
    SLOT_NAMES.forEach((name, i) => {
      const v = VIEWS[name];
      const d = document.createElement("div"); d.className = "slot";
      d.innerHTML = `<span>${i + 1} ${name.split(" · ")[0]} <small>${name.split(" · ")[1] || ""}${v ? (v.night ? " · night" : " · day") : " · empty"}</small></span><button data-a="save" title="Save the current view here">Save</button><button data-a="go" ${v ? "" : "disabled"} title="Go to this view">Go</button>`;
      d.querySelector('[data-a="save"]').onclick = () => { VIEWS[name] = snap(); currentView = name; persist(); buildSlots(); };
      d.querySelector('[data-a="go"]').onclick = () => { if (VIEWS[name]) { currentView = name; goView(VIEWS[name]); } };
      box.appendChild(d);
    });
  }
  function persist() { try { localStorage.setItem(VIEWS_KEY, JSON.stringify(VIEWS)); } catch (e) {} }
  buildSlots();
  $("copyViews").onclick = async () => {
    const txt = JSON.stringify(VIEWS);
    try { await navigator.clipboard.writeText(txt); status("Views copied. Paste them into a note to keep them."); } catch (e) { prompt("Copy these views:", txt); }
  };
  $("pasteViews").onclick = async () => {
    let txt = null; try { txt = await navigator.clipboard.readText(); } catch (e) {}
    if (!txt) txt = prompt("Paste views:");
    try { const v = JSON.parse(txt); if (v && typeof v === "object") { Object.assign(VIEWS, v); persist(); buildSlots(); status("Views pasted."); } } catch (e) { status("That wasn't a set of views."); }
  };

  // ── UI ────────────────────────────────────────────────────────────────────
  const bind = (id, fmt, set) => {
    const el = $(id), out = $(id + "Val");
    const upd = () => { set(+el.value); if (out) out.textContent = fmt(+el.value); };
    el.addEventListener("input", upd); upd();
  };
  const f2 = (v) => v.toFixed(2);
  const hhmm = (m) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(Math.round(m % 60)).padStart(2, "0")}`;
  bind("focal", (v) => v + " mm", (v) => { V.focal = v; });
  $("straight").addEventListener("change", (e) => { V.straight = e.target.checked; });
  bind("speed", (v) => v + " m/s", (v) => { V.speed = v; });
  $("quality").addEventListener("change", (e) => { quality = +e.target.value; fitCanvas(); });
  $("date").addEventListener("change", (e) => { G.date = e.target.value || G.date; updateSun(); sunInfo(); });
  bind("time", (v) => hhmm(v), (v) => { G.minutes = v; updateSun(); sunInfo(); });
  function sunInfo() { const o = $("timeVal"); if (o) o.textContent = `${hhmm(G.minutes)} · sun ${G.sunEl.toFixed(0)}° up`; }
  sunInfo();
  bind("shadowLines", f2, (v) => { G.shadowLines = v; });
  bind("shadowGlass", f2, (v) => { G.shadowGlass = v; });
  bind("ambient", f2, (v) => { G.ambient = v; });
  bind("ledT", (v) => `${v.toFixed(1)} s · ${phaseName(v)}`, (v) => { G.nt.S = v; });
  bind("led", f2, (v) => { G.nt.led = v; });
  bind("tau", (v) => v.toFixed(1), (v) => { G.nt.tau = v; });
  bind("ghost", f2, (v) => { G.nt.ghost = v; });
  bind("idle", f2, (v) => { G.nt.idle = v; });
  bind("interior", f2, (v) => { G.nt.interior = v; });
  bind("warm", f2, (v) => { G.nt.warm = v; });
  bind("bloom", f2, (v) => { G.nt.bloom = v; });
  bind("cell", (v) => v.toFixed(1), (v) => { G.cell = v; });
  bind("density", f2, (v) => { G.density = v; });
  bind("grass", f2, (v) => { G.grass = v; });
  bind("weight", f2, (v) => { G.weight = v; });
  bind("edge", (v) => v.toFixed(2), (v) => { G.edge = v; });
  bind("field", f2, (v) => { G.field = v; });
  bind("fieldOver", f2, (v) => { G.fieldOver = v; });
  bind("accents", f2, (v) => { G.accents = v; });
  bind("sat", f2, (v) => { G.sat = v; buildGlassPalette(); buildCatPalette(); });
  $("style").addEventListener("change", (e) => { G.style = +e.target.value; });
  bind("strength", f2, (v) => { G.strength = v; });
  bind("glyphCols", (v) => v.toFixed(0), (v) => { G.glyphCols = v; });
  bind("glyphRows", (v) => v.toFixed(0), (v) => { G.glyphRows = v; });
  bind("tint", f2, (v) => { G.tint = v; });
  bind("glassGreen", (v) => (v > 0 ? "leaf " : v < 0 ? "teal " : "") + v.toFixed(2), (v) => { G.glassGreen = v; buildGlassPalette(); });
  bind("lodClose", (v) => v.toFixed(0), (v) => { G.lodClose = v; });
  bind("lodFar", (v) => v.toFixed(0), (v) => { G.lodFar = v; });
  bind("trees", f2, (v) => { G.trees = v; });
  bind("people", f2, (v) => { G.people = v; });
  bind("stones", f2, (v) => { G.stones = v; });
  async function regen() { status("Placing trees, people and stones…"); await new Promise((r) => setTimeout(r, 20)); buildEntourage(); await captureProbe(); status("Done."); }
  $("regen").onclick = regen;
  $("reseed").onclick = () => { G.seed = (Math.random() * 1e6) | 0; regen(); };
  $("dayBtn").onclick = () => setNight(false);
  $("nightBtn").onclick = () => setNight(true);
  $("hideBtn").addEventListener("click", () => { $("panel").classList.toggle("hidden"); $("hideBtn").textContent = $("panel").classList.contains("hidden") ? "+" : "–"; });

  // ── Tiled still: off-axis pieces stitched into one 4:3 PNG ───────────────
  // Character cells, line weights and the glass detail levels are worked out for the
  // whole picture ("same look" = as in the preview, only sharper), and every pattern is
  // anchored to the full picture or the world, so the pieces join without seams.
  function tileMatrix(x0, y0, x1, y1, W, H) {
    const xn0 = -1 + 2 * x0 / W, xn1 = -1 + 2 * x1 / W, yt = 1 - 2 * y0 / H, yb = 1 - 2 * y1 / H;
    const m = B.Matrix.Identity();
    const sx = 2 / (xn1 - xn0), tx = -(xn1 + xn0) / (xn1 - xn0), sy = 2 / (yt - yb), ty = -(yt + yb) / (yt - yb);
    m.setRowFromFloats(0, sx, 0, 0, 0); m.setRowFromFloats(1, 0, sy, 0, 0); m.setRowFromFloats(3, tx, ty, 0, 1);
    return m;
  }
  function refreshGbr() {
    const t = gbr.getGBuffer().textures[0], sz = t.getSize();
    if (sz.width !== engine.getRenderWidth() || sz.height !== engine.getRenderHeight()) {
      scene.disableGeometryBufferRenderer(); gbr = scene.enableGeometryBufferRenderer(); gbr.enablePosition = true;
    }
  }
  let cancel = false;
  async function renderStill() {
    const W = +$("outSize").value, H = Math.round(W * 3 / 4);
    const detail = +$("outDetail").value, ss = +$("outSS").value;
    const cssH = canvas.clientHeight || 600;
    const S = (H / cssH) * detail;                       // design px → output px
    const cellOut = G.cell * S;
    const TW = 2000, TH = 1500;
    const MG = Math.min(640, Math.ceil(Math.max(64, cellOut * 3, G.night ? 24 * H / 900 * 4.5 : 0)));
    const nx = Math.ceil(W / TW), ny = Math.ceil(H / TH);
    let big, bctx;
    try { big = document.createElement("canvas"); big.width = W; big.height = H; bctx = big.getContext("2d", { alpha: false }); if (!bctx) throw 0; }
    catch (e) { status("This browser can't hold a picture that big. Try a smaller size."); return; }
    offline = true; cancel = false;
    $("renderBtn").textContent = "Cancel"; $("renderBtn").classList.add("on");
    engine.stopRenderLoop(loop);
    const prevMap = csm.mapSize;
    pxOverride = S * ss;
    engine.setHardwareScalingLevel(1);
    engine.setSize((TW + 2 * MG) * ss, (TH + 2 * MG) * ss);
    csm.mapSize = 4096;
    refreshGbr();
    fitBloom(H * ss);
    const t0 = performance.now();
    try {
      for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
        if (cancel) break;
        const x0 = i * TW - MG, y0 = j * TH - MG, x1 = x0 + TW + 2 * MG, y1 = y0 + TH + 2 * MG;
        tile = { m: tileMatrix(x0, y0, x1, y1, W, H), ox: x0 * ss, oy: (H - y1) * ss };
        applyCamera();
        await scene.whenReadyAsync();
        scene.render(); scene.render(); scene.render();
        const cw = Math.min(TW, W - i * TW), ch = Math.min(TH, H - j * TH);
        bctx.drawImage(canvas, MG * ss, MG * ss, cw * ss, ch * ss, i * TW, j * TH, cw, ch);
        status(`Rendering piece ${j * nx + i + 1} of ${nx * ny} · ${W}×${H}`);
        await new Promise((r) => setTimeout(r, 0));
      }
    } catch (e) { console.error(e); status("Render failed: " + e.message); }
    finally {
      tile = null; pxOverride = null; csm.mapSize = prevMap;
      fitCanvas(); refreshGbr();
      offline = false; lastT = performance.now();
      engine.runRenderLoop(loop);
      $("renderBtn").textContent = "Render PNG"; $("renderBtn").classList.remove("on");
    }
    if (cancel) { status("Render cancelled."); return; }
    status("Writing the PNG…");
    const blob = await new Promise((r) => big.toBlob(r, "image/png"));
    if (!blob) { status("Couldn't write a PNG that big. Try a smaller size."); return; }
    const vname = currentView.split(" · ")[0].toLowerCase().replace(/[^a-z0-9]+/g, "-");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `plundertectonics_vignette_${vname}_${G.night ? "night" : "day"}_${W}x${H}${ss > 1 ? "_ss2" : ""}_${Date.now()}.png`;
    a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 20000);
    status(`Saved ${W}×${H} (${nx * ny} pieces, ${((performance.now() - t0) / 1000).toFixed(0)} s).`);
  }
  $("renderBtn").onclick = () => { if (offline) { cancel = true; return; } renderStill(); };

  window.vig = { scene, engine, cam, G, V, csm, gbr: () => gbr, meshes, ENT, bldg, applyCamera, setNight, goView, snap, renderStill, captureProbe, ascii, edges };

  status("Compiling shaders…");
  scene.executeWhenReady(() => {
    setInterval(() => {
      if (offline) return;
      status(`${engine.getFps().toFixed(0)} fps · ${canvas.width}×${canvas.height} px\n` +
             `camera ${V.pos.x.toFixed(0)}, ${V.pos.y.toFixed(0)} m up, ${V.pos.z.toFixed(0)} · ${V.focal} mm`);
    }, 500);
  });
  const loop = () => scene.render();
  engine.runRenderLoop(loop);
})().catch((e) => {
  console.error(e);
  document.getElementById("status").textContent = "Error: " + e.message + " (see browser console)";
});
