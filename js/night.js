// ─────────────────────────────────────────────────────────────────────────────
// NIGHT SEQUENCE (step 4) — loaded by lines.js only when "Night" is switched on.
//
//   1 sunset ............ the shadow climbs the towers, paper goes dark
//   2 falling stars ..... uneven sweep down the LED strips; warm interior
//                         lights come on one by one
//   3 radar ............. one full rotation around the towers, against the camera
//   4 pings ............. rings from the plaza climb the facades
//   5 slices ............ three planes pass through; the last one is level and
//                         rises to the top
//
// LEDs are P7 phosphor: blue-white flash, long yellow-green afterglow.
// Every light is worked out from the sequence clock alone, so the scrub slider
// and the offline render always show exactly the same frame.
// ─────────────────────────────────────────────────────────────────────────────
(function () {
  let L, G, on = false, inited = false;
  let seqT = 0, seqPlaying = true, loop = true, pace = 1, seqT0 = 0, seqRender = false;
  let bloom = null, bloomAmt = 1.0, lastUi = 0, interiorAmt = 0.22;

  // Timeline, in sequence seconds (pace 1). Radar: 2π / 0.85 rad/s ≈ 7.4 s per turn.
  const T = { sunset: 14, stars: 11.5, radar: 28, ping: 37, slice: 52, end: 79 };
  const OMEGA = 0.85;
  const PHASES = [[0, "Sunset"], [T.stars, "Falling stars"], [T.radar, "Radar sweep"], [T.ping, "Pings"], [T.slice, "Slices"], [T.end - 3, "Afterglow"]];
  const ease = (x) => { x = Math.min(1, Math.max(0, x)); return x * x * (3 - 2 * x); };
  const smooth = (a, b, x) => ease((x - a) / (b - a));
  const mix = (a, b, k) => a + (b - a) * k;
  const phaseName = (t) => { let n = PHASES[0][1]; for (const [s, name] of PHASES) if (t >= s) n = name; return n; };

  // ── Bloom: bright parts → blurred → added back over the drawing ────────────
  function makeBloom() {
    const B = BABYLON, cam = L.cam, eng = L.engine;
    B.Effect.ShadersStore["lnBrightFragmentShader"] = `
      precision highp float; varying vec2 vUV; uniform sampler2D textureSampler; uniform float lnTh;
      void main() {
        vec3 c = texture2D(textureSampler, vUV).rgb;
        float l = max(max(c.r, c.g), c.b);
        gl_FragColor = vec4(c * smoothstep(lnTh, lnTh + 0.25, l), 1.0);
      }`;
    B.Effect.ShadersStore["lnBloomFragmentShader"] = `
      precision highp float; varying vec2 vUV; uniform sampler2D textureSampler; uniform sampler2D lnBase;
      uniform float lnAmt;
      void main() {
        vec3 base = texture2D(lnBase, vUV).rgb;
        vec3 b1 = texture2D(textureSampler, vUV).rgb;
        gl_FragColor = vec4(base + b1 * lnAmt, 1.0);
      }`;
    const bright = new B.PostProcess("lnBright", "lnBright", ["lnTh"], null, 0.5, cam, B.Texture.BILINEAR_SAMPLINGMODE, eng);
    bright.onApply = (e) => e.setFloat("lnTh", 0.3);
    const bh = new B.BlurPostProcess("lnBlurH", new B.Vector2(1, 0), 24, 0.25, cam, B.Texture.BILINEAR_SAMPLINGMODE, eng);
    const bv = new B.BlurPostProcess("lnBlurV", new B.Vector2(0, 1), 24, 0.25, cam, B.Texture.BILINEAR_SAMPLINGMODE, eng);
    const comb = new B.PostProcess("lnBloom", "lnBloom", ["lnAmt"], ["lnBase"], 1.0, cam, B.Texture.BILINEAR_SAMPLINGMODE, eng);
    comb.onApply = (e) => { e.setTextureFromPostProcessOutput("lnBase", L.edges); e.setFloat("lnAmt", bloomAmt * 1.4 * smooth(0.93, 1.0, G.nightGlobal)); };   // only once the paper is dark
    return { list: [bright, bh, bv, comb], bh, bv, kernelFor: 0 };
  }
  function attachBloom(yes) {
    if (!bloom) { if (!yes) return; bloom = makeBloom(); return; }
    for (const pp of bloom.list) { L.cam.detachPostProcess(pp); }
    if (yes) for (const pp of bloom.list) L.cam.attachPostProcess(pp);
  }
  // keep the glow the same size relative to the picture at any render size
  function fitBloom() {
    if (!bloom) return;
    const k = Math.max(8, Math.round(24 * L.engine.getRenderHeight() / 900));
    if (k !== bloom.kernelFor) { bloom.bh.kernel = k; bloom.bv.kernel = k; bloom.kernelFor = k; }
  }

  // ── Uniforms from the clock ───────────────────────────────────────────────
  function apply() {
    const S = seqT, n = G.nt;
    const prog = ease(S / T.sunset);
    n.prog = prog; n.S = S;
    n.tStars = T.stars; n.tRadar = T.radar; n.tPing = T.ping; n.tSlice = T.slice;
    n.theta0 = Math.atan2(G.sun.z, G.sun.x);              // the beam starts where the sun went down
    n.omega = OMEGA; n.sigma = -1;                         // against the camera's turn
    n.interior = interiorAmt * smooth(T.stars - 1, T.radar + 2, S);
    // dusk blue first, then near-black
    const late = smooth(0.45, 1, prog);
    n.paper = [mix(0.13, 0.025, late), mix(0.16, 0.03, late), mix(0.26, 0.045, late)];
    G.nightGlobal = prog;
    const k = ease(prog * 1.1);
    L.scene.clearColor.set(mix(1, n.paper[0], k), mix(1, n.paper[1], k), mix(1, n.paper[2], k), 1);
    fitBloom();
  }

  const ext = {
    beforeRender(dt, offline) {
      if (!on) return;
      if (!offline && seqPlaying) {
        seqT += dt * pace;
        if (seqT > T.end) { if (loop) seqT = 0; else { seqT = T.end; setPlaying(false); } }
      }
      apply();
      const now = performance.now();
      if (!offline && now - lastUi > 100) { lastUi = now; showTime(); }
    },
    offlineStart(opts) { if (!on) return; seqRender = !!(opts && opts.label === "_sequence"); seqT0 = seqRender ? 0 : seqT; },
    offlineFrame(i, fps) {
      if (!on) return;
      seqT = seqT0 + (i / fps) * pace;
      if (!seqRender && loop) seqT %= T.end; else seqT = Math.min(seqT, T.end);
    },
    offlineEnd() { seqRender = false; }
  };

  // ── Panel ─────────────────────────────────────────────────────────────────
  const $ = (id) => document.getElementById(id);
  function buildPanel() {
    $("nightPanel").innerHTML = `
      <div class="row"><button id="nPlay" class="on">Pause sequence</button><button id="nRestart">Restart</button></div>
      <label>Time <span class="val" id="nTimeVal"></span>
        <input type="range" id="nTime" min="0" max="${T.end}" step="0.05" value="0"></label>
      <label class="check"><input type="checkbox" id="nLoop" checked> Loop the sequence</label>
      <label>Pace <span class="val" id="nPaceVal"></span>
        <input type="range" id="nPace" min="0.5" max="1.6" step="0.05" value="1"></label>
      <label>Afterglow (s) <span class="val" id="nTauVal"></span>
        <input type="range" id="nTau" min="0.4" max="4" step="0.1" value="1.4"></label>
      <label>LED brightness <span class="val" id="nLedVal"></span>
        <input type="range" id="nLed" min="0" max="2.5" step="0.05" value="1.2"></label>
      <label>Refraction ghosts <span class="val" id="nGhostVal"></span>
        <input type="range" id="nGhost" min="0" max="1" step="0.05" value="0.6"></label>
      <label>Idle glow <span class="val" id="nIdleVal"></span>
        <input type="range" id="nIdle" min="0" max="0.3" step="0.01" value="0.05"></label>
      <label>Interior lights <span class="val" id="nIntVal"></span>
        <input type="range" id="nInt" min="0" max="1" step="0.05" value="0.22"></label>
      <label>Bloom <span class="val" id="nBloomVal"></span>
        <input type="range" id="nBloom" min="0" max="2" step="0.05" value="1"></label>
      <div class="row"><button id="nRender" title="Uses the size, supersampling, fps and format set under High-quality render">Render whole sequence</button></div>
      <div id="nInfo" style="color:#555; margin-top:4px;"></div>`;
    const bind = (id, fmt, set) => {
      const el = $(id), out = $(id + "Val");
      const upd = () => { set(+el.value); if (out) out.textContent = fmt(+el.value); };
      el.addEventListener("input", upd); upd();
    };
    bind("nPace", (v) => v.toFixed(2) + "×", (v) => { pace = v; showInfo(); });
    bind("nTau", (v) => v.toFixed(1), (v) => { G.nt.tau = v; });
    bind("nLed", (v) => v.toFixed(2), (v) => { G.nt.led = v; });
    bind("nGhost", (v) => v.toFixed(2), (v) => { G.nt.ghost = v; });
    bind("nIdle", (v) => v.toFixed(2), (v) => { G.nt.idle = v; });
    bind("nInt", (v) => v.toFixed(2), (v) => { interiorAmt = v; });
    bind("nBloom", (v) => v.toFixed(2), (v) => { bloomAmt = v; });
    $("nTime").addEventListener("input", (e) => { seqT = +e.target.value; setPlaying(false); showTime(true); });
    $("nPlay").addEventListener("click", () => setPlaying(!seqPlaying));
    $("nRestart").addEventListener("click", () => { seqT = 0; setPlaying(true); });
    $("nLoop").addEventListener("change", (e) => { loop = e.target.checked; });
    $("nRender").addEventListener("click", () => {
      if (L.isOffline()) { L.renderSequence(); return; }
      L.renderSequence(T.end / pace, "_sequence");
    });
    showInfo();
  }
  function setPlaying(p) { seqPlaying = p; const b = $("nPlay"); if (b) { b.textContent = p ? "Pause sequence" : "Play sequence"; b.classList.toggle("on", p); } }
  function showTime(fromSlider) {
    const el = $("nTime"); if (!el) return;
    if (!fromSlider) el.value = seqT;
    $("nTimeVal").textContent = `${seqT.toFixed(1)} s · ${phaseName(seqT)}`;
  }
  function showInfo() {
    const el = $("nInfo"); if (!el) return;
    const secs = T.end / pace, turns = secs / L.secPerTurn();
    el.textContent = `Whole sequence: ${secs.toFixed(0)} s of video (${turns.toFixed(2)} camera turns at the current seconds per turn).`;
  }

  // ── On / off ──────────────────────────────────────────────────────────────
  function setOn(v) {
    on = v; G.nightOn = v;
    for (const m of L.LINE_MATS) m.lnPlugin.markAllDefinesAsDirty();   // recompile with / without the night code
    attachBloom(v);
    $("nightPanel").style.display = v ? "" : "none";
    if (v) { seqT = 0; setPlaying(true); apply(); L.status("Compiling the night shaders… (a few seconds)"); }
    else { G.nightGlobal = 0; L.scene.clearColor.set(1, 1, 1, 1); }
  }

  window.LnNight = {
    init(lines) {
      if (inited) return; inited = true;
      L = lines; G = lines.G;
      L.EXT.push(ext);
      buildPanel();
    },
    setOn,
    get time() { return seqT; }, set time(t) { seqT = t; },
    T
  };
})();
