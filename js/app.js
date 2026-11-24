(async function () {
  const $ = (id) => document.getElementById(id);
  const setLoading = (t) => { $("loadingText").textContent = t; };

  // ── Engine & scene ─────────────────────────────────────────────────────────
  const canvas = $("renderCanvas");
  const engine = new BABYLON.Engine(canvas, true, { preserveDrawingBuffer: true, stencil: true, antialias: true });
  engine.setHardwareScalingLevel(1 / Math.min(window.devicePixelRatio || 1, 1.5));
  const scene = new BABYLON.Scene(engine);
  scene.useRightHandedSystem = true;              // matches glTF; +X east, +Y up, -Z north
  scene.clearColor = new BABYLON.Color4(0.72, 0.78, 0.84, 1);
  scene.skipPointerMovePicking = true;

  async function headOk(url) {
    try { const r = await fetch(url, { method: "HEAD", cache: "no-store" }); return r.ok; } catch (e) { return false; }
  }

  // ── Environment (sky light + reflections) ─────────────────────────────────
  setLoading("Loading sky…");
  const hdrCandidates = [
    "textures/hdri/sky_2k.hdr",
    "textures/hdri/kloofendal_48d_partly_cloudy_puresky_2k.hdr",
    "textures/hdri/kloofendal_48d_partly_cloudy_2k.hdr"
  ];
  let env = null, envSource = "Babylon default sky";
  for (const u of hdrCandidates) {
    if (await headOk(u)) { env = new BABYLON.HDRCubeTexture(u, scene, 256, false, true, false, true); envSource = u.split("/").pop(); break; }
  }
  if (!env) env = BABYLON.CubeTexture.CreateFromPrefilteredData("https://assets.babylonjs.com/environments/environmentSpecular.env", scene);
  scene.environmentTexture = env;
  scene.environmentIntensity = 0.85;
  const sky = scene.createDefaultSkybox(env, true, 30000, 0.2, false);
  sky.isPickable = false;

  // ── Load the model ────────────────────────────────────────────────────────
  setLoading("Loading model…");
  // models/manifest.json lists the exported parts; each part has a .glb, a .json
  // and (for repeated blocks) a .bin of instance placements.
  const manifest = await (await fetch("models/manifest.json", { cache: "no-store" })).json();
  const v = manifest.version;
  const meshes = [];
  let instanceCount = 0;
  for (const part of manifest.parts) {
    setLoading(`Loading ${part.replace(/_/g, " ")}…`);
    const info = await (await fetch(`models/${part}.json?v=${v}`)).json();
    const res = await BABYLON.SceneLoader.ImportMeshAsync("", "models/", `${info.glb}?v=${v}`, scene, null, ".glb");
    const matBuf = info.bin ? new Float32Array(await (await fetch(`models/${info.bin}?v=${v}`)).arrayBuffer()) : null;
    for (const m of res.meshes) {
      if (!m.getTotalVertices || m.getTotalVertices() === 0) continue;
      if (m.name.startsWith("I|") && matBuf) {
        const def = info.defs[m.name.split("|")[1]];
        if (!def) continue;
        m.thinInstanceSetBuffer("matrix", matBuf.subarray(def.start * 16, (def.start + def.count) * 16), 16, true);
        m.thinInstanceRefreshBoundingInfo(false);
        instanceCount += def.count;
      }
      meshes.push(m);
    }
  }
  for (const m of meshes) { m.isPickable = false; m.freezeWorldMatrix(); m.doNotSyncBoundingInfo = true; }

  // ── Materials ─────────────────────────────────────────────────────────────
  setLoading("Building materials…");
  const loaderMats = new Set();
  const library = {};
  for (const m of meshes) {
    const name = m.material ? m.material.name : "default";
    if (m.material) loaderMats.add(m.material);
    if (!library[name]) library[name] = await window.MaterialLibrary.build(name, scene);
    m.material = library[name];
  }
  loaderMats.forEach((mt) => mt.dispose(true, true));

  const byMat = (n) => meshes.filter((m) => m.material && m.material.name === n);
  const glassMeshes = byMat("glass_green");
  const ledMeshes = byMat("led_red");
  const opaque = meshes.filter((m) => !glassMeshes.includes(m));

  // ── Even fill light for painted surfaces ──────────────────────────────────
  // Undersides are lit only by the sky image, whose lower half is brown ground,
  // so they turn brown. A neutral light from above and below, limited to the
  // meshes of that material, keeps top and bottom faces the same colour.
  const fills = [];
  for (const mat of Object.values(library)) {
    if (!mat._fill) continue;
    const f = new BABYLON.HemisphericLight("fill_" + mat.name, new BABYLON.Vector3(0, 1, 0), scene);
    f.diffuse = new BABYLON.Color3(1, 1, 1);
    f.groundColor = new BABYLON.Color3(1, 1, 1);   // same from below as from above
    f.specular = BABYLON.Color3.Black();
    f.includedOnlyMeshes = byMat(mat.name);
    f._base = mat._fill;
    fills.push(f);
  }

  // ── Bounds ────────────────────────────────────────────────────────────────
  function boundsOf(list) {
    let min = new BABYLON.Vector3(Infinity, Infinity, Infinity), max = min.scale(-1);
    for (const m of list) {
      const bb = m.getBoundingInfo().boundingBox;
      min = BABYLON.Vector3.Minimize(min, bb.minimumWorld); max = BABYLON.Vector3.Maximize(max, bb.maximumWorld);
    }
    return { min, max, center: min.add(max).scale(0.5), size: max.subtract(min) };
  }
  const site = boundsOf(meshes);
  const buildingMeshes = meshes.filter((m) => m.name.includes("Layer 06") || m.name.includes("Facade"));
  const bldg = boundsOf(buildingMeshes.length ? buildingMeshes : meshes);
  const bldgDiag = bldg.size.length();

  // ── Sun ───────────────────────────────────────────────────────────────────
  const sun = new BABYLON.DirectionalLight("sun", new BABYLON.Vector3(0, -1, 0), scene);
  sun.intensity = 3.2;
  const shadows = new BABYLON.CascadedShadowGenerator(2048, sun);
  shadows.numCascades = 4;
  shadows.lambda = 0.9;
  shadows.stabilizeCascades = true;
  shadows.shadowMaxZ = 1500;
  shadows.filteringQuality = BABYLON.ShadowGenerator.QUALITY_MEDIUM;
  shadows.usePercentageCloserFiltering = true;
  shadows.bias = 0.0015;
  shadows.normalBias = 0.015;
  shadows.depthClamp = true;
  // City ground (roads, lots, park, water…) only receives shadows: it's flat,
  // so casting would cost a lot for nothing. Context buildings do cast.
  const noCast = (m) => ledMeshes.includes(m) ||
    (m.name.startsWith("S|context::") && !/::(buildings|temple|lamps)/.test(m.name));
  for (const m of opaque) { if (!noCast(m)) shadows.addShadowCaster(m, false); m.receiveShadows = true; }
  for (const m of glassMeshes) m.receiveShadows = true;

  // ── Cameras ───────────────────────────────────────────────────────────────
  const cam = new BABYLON.ArcRotateCamera("orbit", -Math.PI / 2, 1.1, bldgDiag, bldg.center.clone(), scene);
  cam.attachControl(canvas, true);
  cam.fov = 0.8;
  cam.minZ = 0.5; cam.maxZ = 40000;
  cam.wheelDeltaPercentage = 0.015;
  cam.lowerRadiusLimit = 1; cam.upperRadiusLimit = 6000;
  cam.lowerBetaLimit = 0.001; cam.upperBetaLimit = Math.PI / 2;
  cam.inertia = 0.85; cam.panningInertia = 0.85;

  const walk = new BABYLON.UniversalCamera("walk", new BABYLON.Vector3(0, 0, 0), scene);
  walk.minZ = 0.1; walk.maxZ = 40000; walk.fov = 0.9;
  walk.speed = 0.6; walk.angularSensibility = 2500; walk.inertia = 0.8;
  walk.keysUp = [87]; walk.keysDown = [83]; walk.keysLeft = [65]; walk.keysRight = [68];
  walk.keysUpward = [69]; walk.keysDownward = [81];

  scene.activeCamera = cam;
  let isOrtho = false;

  // Orthographic views keep the camera far away (so nothing clips) and zoom by
  // changing the size of the view instead of the camera distance.
  const ORTHO_DIST = Math.max(3000, site.size.length() * 2);
  let orthoHalf = bldgDiag * 0.5;
  canvas.addEventListener("wheel", (e) => {
    if (isOrtho && scene.activeCamera === cam) orthoHalf = Math.min(4000, Math.max(2, orthoHalf * Math.exp(e.deltaY * 0.0012)));
  }, { passive: true });

  scene.onBeforeRenderObservable.add(() => {
    if (isOrtho && scene.activeCamera === cam) {
      const a = engine.getAspectRatio(cam);
      cam.orthoTop = orthoHalf; cam.orthoBottom = -orthoHalf; cam.orthoLeft = -orthoHalf * a; cam.orthoRight = orthoHalf * a;
      cam.panningSensibility = 1400 / orthoHalf;
    } else {
      cam.panningSensibility = 700 / Math.max(cam.radius, 1);
    }
  });

  // ── Post-processing ───────────────────────────────────────────────────────
  const cams = [cam, walk];
  const pipeline = new BABYLON.DefaultRenderingPipeline("pipeline", true, scene, cams);
  pipeline.samples = 4;
  pipeline.fxaaEnabled = true;
  pipeline.imageProcessingEnabled = true;
  pipeline.imageProcessing.toneMappingEnabled = true;
  pipeline.imageProcessing.toneMappingType = BABYLON.ImageProcessingConfiguration.TONEMAPPING_ACES;
  pipeline.imageProcessing.exposure = 1.0;
  pipeline.imageProcessing.contrast = 1.08;

  let ssao = null;
  try {
    ssao = new BABYLON.SSAO2RenderingPipeline("ssao", scene, { ssaoRatio: 0.5, blurRatio: 1 }, [cam, walk]);
    ssao.radius = 1.2; ssao.totalStrength = 1.1; ssao.samples = 16; ssao.maxZ = 400; ssao.expensiveBlur = true;
  } catch (e) { console.warn("SSAO unavailable", e); }

  const glow = new BABYLON.GlowLayer("glow", scene, { mainTextureRatio: 0.5, blurKernelSize: 32 });
  glow.intensity = 0.7;
  for (const m of ledMeshes) glow.addIncludedOnlyMesh(m);

  // ── Glass refraction: what is seen THROUGH the glass ──────────────────────
  // Fast:     the glass looks through to the sky image (no extra cost).
  // Accurate: the opaque scene is drawn into a texture the glass looks through.
  //           It re-renders only when the view or lighting changes, so a still
  //           view (e.g. one being exported) costs almost nothing.
  const refractRT = new BABYLON.RenderTargetTexture("glassRefraction", 1024, scene, true, undefined,
    BABYLON.Constants.TEXTURETYPE_HALF_FLOAT);
  refractRT.renderList = [sky, ...opaque];          // glass itself is left out
  refractRT.ignoreCameraViewport = true;
  refractRT.gammaSpace = false;
  refractRT.lodGenerationScale = 1; refractRT.lodGenerationOffset = -4;
  refractRT.clearColor = scene.clearColor.clone();
  refractRT.refreshRate = BABYLON.RenderTargetTexture.REFRESHRATE_RENDER_ONCE;
  let glassAccurate = false;
  const refreshGlass = () => refractRT.resetRefreshCounter();
  const lastView = new BABYLON.Matrix(), lastProj = new BABYLON.Matrix();
  scene.onBeforeRenderObservable.add(() => {
    if (!glassAccurate || !scene.activeCamera) return;
    const vm = scene.activeCamera.getViewMatrix(), pm = scene.activeCamera.getProjectionMatrix();
    if (!vm.equals(lastView) || !pm.equals(lastProj)) { lastView.copyFrom(vm); lastProj.copyFrom(pm); refreshGlass(); }
  });
  function setGlassRefraction(mode) {
    const g = library["glass_green"];
    glassAccurate = mode === "accurate";
    const i = scene.customRenderTargets.indexOf(refractRT);
    if (glassAccurate && i < 0) scene.customRenderTargets.push(refractRT);
    if (!glassAccurate && i >= 0) scene.customRenderTargets.splice(i, 1);
    if (g) g.subSurface.refractionTexture = glassAccurate ? refractRT : scene.environmentTexture;
    if (glassAccurate) refreshGlass();
  }

  // ── Glass reflections of the scene (rendered once, box-projected) ─────────
  const probe = new BABYLON.ReflectionProbe("probe", 512, scene, true, true);
  probe.position = new BABYLON.Vector3(bldg.center.x, bldg.min.y + Math.min(30, bldg.size.y * 0.25), bldg.center.z);
  probe.refreshRate = BABYLON.RenderTargetTexture.REFRESHRATE_RENDER_ONCE;
  probe.renderList.push(sky, ...opaque);
  probe.cubeTexture.boundingBoxSize = site.size.scale(1.05);
  probe.cubeTexture.boundingBoxPosition = site.center;
  const glassMat = library["glass_green"];
  // Lighting changes (sun, LEDs, shadows) refresh both the reflections and,
  // straight away, the accurate glass refraction.
  const refreshProbe = (() => { let t; return () => { refreshGlass(); clearTimeout(t); t = setTimeout(() => probe.cubeTexture.resetRefreshCounter(), 250); }; })();
  function setProbe(on) { if (glassMat) glassMat.reflectionTexture = on ? probe.cubeTexture : null; if (on) refreshProbe(); }

  // ── Sun path ──────────────────────────────────────────────────────────────
  let sunPathLines = null, hourDots = [];
  const sunMarker = BABYLON.MeshBuilder.CreateSphere("sunMarker", { diameter: bldgDiag * 0.025, segments: 12 }, scene);
  const sunMarkerMat = new BABYLON.StandardMaterial("sunMarkerMat", scene);
  sunMarkerMat.emissiveColor = new BABYLON.Color3(1, 0.85, 0.4); sunMarkerMat.disableLighting = true;
  sunMarker.material = sunMarkerMat; sunMarker.isPickable = false;
  const pathRadius = bldgDiag * 0.75;

  function buildSunPath(dateStr) {
    if (sunPathLines) sunPathLines.dispose();
    hourDots.forEach((d) => d.dispose()); hourDots = [];
    const pts = [];
    for (let t = 0; t <= 1440; t += 5) {
      const p = window.solarPosition(dateStr, t);
      if (p.elevation > -1) pts.push(bldg.center.add(window.sunVector(p.azimuth, p.elevation).scale(pathRadius)));
      if (t % 60 === 0 && p.elevation > 0) {
        const d = BABYLON.MeshBuilder.CreateSphere("hour", { diameter: bldgDiag * 0.008, segments: 6 }, scene);
        d.position = bldg.center.add(window.sunVector(p.azimuth, p.elevation).scale(pathRadius));
        d.material = sunMarkerMat; d.isPickable = false; hourDots.push(d);
      }
    }
    sunPathLines = pts.length > 1 ? BABYLON.MeshBuilder.CreateLines("sunPath", { points: pts }, scene) : null;
    if (sunPathLines) { sunPathLines.color = new BABYLON.Color3(1, 0.8, 0.35); sunPathLines.isPickable = false; }
    setSunPathVisible($("showSunPath").checked);
  }
  function setSunPathVisible(on) {
    if (sunPathLines) sunPathLines.setEnabled(on);
    hourDots.forEach((d) => d.setEnabled(on));
    sunMarker.setEnabled(on);
  }

  function updateSun() {
    const dateStr = $("sunDate").value, mins = +$("sunTime").value;
    const p = window.solarPosition(dateStr, mins);
    const toSun = window.sunVector(p.azimuth, p.elevation);
    sun.direction = toSun.scale(-1);
    sun.position = bldg.center.add(toSun.scale(2000));
    const k = Math.max(0, Math.min(1, p.elevation / 12));
    sun.intensity = 3.2 * k;
    const warm = Math.max(0, Math.min(1, p.elevation / 25));
    sun.diffuse = new BABYLON.Color3(1, 0.78 + 0.2 * warm, 0.6 + 0.35 * warm);
    const skyK = Math.max(0, Math.min(1, (p.elevation + 4) / 20));
    scene.environmentIntensity = 0.12 + 0.73 * skyK;
    fills.forEach((f) => { f.intensity = f._base * (0.15 + 0.85 * skyK); });   // fill dims at dusk with the sky
    sunMarker.position = bldg.center.add(toSun.scale(pathRadius));
    const hh = Math.floor(mins / 60), mm = String(mins % 60).padStart(2, "0");
    $("sunTimeLabel").textContent = `${hh}:${mm}`;
    $("sunReadout").textContent = `Azimuth ${p.azimuth.toFixed(1)}° · Altitude ${p.elevation.toFixed(1)}°` + (p.elevation < 0 ? " (below horizon)" : "");
    refreshProbe();
  }

  // ── Views ─────────────────────────────────────────────────────────────────
  function orbitTo(dir, size, ortho) {
    scene.activeCamera.detachControl();
    scene.activeCamera = cam;
    cam.attachControl(canvas, true);
    isOrtho = ortho;
    cam.mode = ortho ? BABYLON.Camera.ORTHOGRAPHIC_CAMERA : BABYLON.Camera.PERSPECTIVE_CAMERA;
    cam.target = bldg.center.clone();
    if (ortho) {
      orthoHalf = size * 0.5;
      cam.lowerRadiusLimit = cam.upperRadiusLimit = ORTHO_DIST;   // wheel zooms the view size instead
      cam.minZ = 1; cam.maxZ = ORTHO_DIST * 3;
      cam.setPosition(bldg.center.add(dir.normalize().scale(ORTHO_DIST)));
      shadows.shadowMaxZ = ORTHO_DIST + site.size.length();
    } else {
      cam.lowerRadiusLimit = 1; cam.upperRadiusLimit = 6000;
      cam.minZ = 0.5; cam.maxZ = 40000;
      cam.setPosition(bldg.center.add(dir.normalize().scale(size)));
      shadows.shadowMaxZ = 1500;
    }
    if (ssao) ssao.totalStrength = ortho ? 0 : (+$("aoToggle").checked ? 1.1 : 0);
  }
  const views = {
    "perspective": () => orbitTo(new BABYLON.Vector3(-0.8, 0.55, 0.9), bldgDiag * 0.95, false),
    "plan":        () => orbitTo(new BABYLON.Vector3(0, 1, 0.0005), bldgDiag * 0.9, true),
    "axon-sw":     () => orbitTo(new BABYLON.Vector3(-1, 1, 1), bldgDiag * 0.95, true),
    "axon-se":     () => orbitTo(new BABYLON.Vector3(1, 1, 1), bldgDiag * 0.95, true),
    "axon-ne":     () => orbitTo(new BABYLON.Vector3(1, 1, -1), bldgDiag * 0.95, true),
    "axon-nw":     () => orbitTo(new BABYLON.Vector3(-1, 1, -1), bldgDiag * 0.95, true),
    "elev-s":      () => orbitTo(new BABYLON.Vector3(0, 0, 1), bldgDiag * 0.85, true),
    "elev-n":      () => orbitTo(new BABYLON.Vector3(0, 0, -1), bldgDiag * 0.85, true),
    "elev-e":      () => orbitTo(new BABYLON.Vector3(1, 0, 0), bldgDiag * 0.85, true),
    "elev-w":      () => orbitTo(new BABYLON.Vector3(-1, 0, 0), bldgDiag * 0.85, true),
    "walk": () => {
      scene.activeCamera.detachControl();
      isOrtho = false;
      shadows.shadowMaxZ = 1500;
      walk.position = new BABYLON.Vector3(bldg.center.x, bldg.min.y + 1.7, bldg.max.z + 25);
      walk.setTarget(new BABYLON.Vector3(bldg.center.x, bldg.min.y + 10, bldg.center.z));
      scene.activeCamera = walk;
      walk.attachControl(canvas, true);
      if (ssao) ssao.totalStrength = +$("aoToggle").checked ? 1.1 : 0;
    }
  };
  const hints = {
    walk: "W A S D to move · Q / E down / up · drag to look",
    default: "Drag to orbit · right-drag to pan · scroll to zoom"
  };
  document.querySelectorAll("[data-view]").forEach((b) => b.addEventListener("click", () => {
    document.querySelectorAll("[data-view]").forEach((x) => x.classList.remove("active"));
    b.classList.add("active");
    views[b.dataset.view]();
    $("viewHint").textContent = hints[b.dataset.view] || hints.default;
  }));

  // ── UI wiring ─────────────────────────────────────────────────────────────
  const today = new Date();
  $("sunDate").value = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
  $("sunTime").value = 900;
  $("sunDate").addEventListener("change", () => { buildSunPath($("sunDate").value); updateSun(); });
  $("sunTime").addEventListener("input", updateSun);
  $("showSunPath").addEventListener("change", (e) => setSunPathVisible(e.target.checked));

  const ledMat = library["led_red"];
  function setLeds(on) {
    if (!ledMat) return;
    const d = ledMat._ledDef;
    ledMat.emissiveColor = on ? new BABYLON.Color3(...d.color) : BABYLON.Color3.Black();
    glow.isEnabled = on;
    refreshProbe();
  }
  $("ledToggle").addEventListener("change", (e) => setLeds(e.target.checked));
  $("exposure").addEventListener("input", (e) => { pipeline.imageProcessing.exposure = +e.target.value; });
  $("shadowToggle").addEventListener("change", (e) => { sun.shadowEnabled = e.target.checked; refreshProbe(); });
  $("aoToggle").addEventListener("change", (e) => { if (ssao) ssao.totalStrength = (e.target.checked && !isOrtho) ? 1.1 : 0; });
  $("probeToggle").addEventListener("change", (e) => setProbe(e.target.checked));
  document.querySelectorAll("[data-glass]").forEach((b) => b.addEventListener("click", () => {
    document.querySelectorAll("[data-glass]").forEach((x) => x.classList.remove("active"));
    b.classList.add("active");
    setGlassRefraction(b.dataset.glass);
  }));

  buildSunPath($("sunDate").value);
  updateSun();
  setProbe(true);
  setGlassRefraction("fast");
  views.perspective();

  // ── Status ────────────────────────────────────────────────────────────────
  const texNotes = Object.values(library)
    .filter((m) => m._textureStatus)
    .map((m) => `${m.name}: ${m._textureStatus.diffuse ? "photo texture" : "built-in look (texture not found)"}`);
  setInterval(() => {
    $("stats").innerHTML = `${engine.getFps().toFixed(0)} fps · ${meshes.length} meshes · ${instanceCount.toLocaleString()} instances<br>` +
      `Sky: ${envSource}<br>` + texNotes.join("<br>");
  }, 1000);

  window.app = { scene, engine, cam, walk, library, sun, shadows, probe };  // handy for debugging
  setLoading("Compiling shaders…");
  scene.executeWhenReady(() => { $("loading").classList.add("done"); });
  engine.runRenderLoop(() => scene.render());
  window.addEventListener("resize", () => engine.resize());
})().catch((e) => {
  console.error(e);
  document.getElementById("loadingText").textContent = "Error: " + e.message + " (see browser console)";
});
