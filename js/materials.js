// ─────────────────────────────────────────────────────────────────────────────
// MATERIAL LIBRARY
// Each Rhino layer is mapped to one of these names during export. To add a
// material later (e.g. "wood_oak"), add an entry here and use that name in the
// exporter's layer mapping. Unknown names fall back to a neutral grey.
//
// UVs are exported in real-world METERS, so `tile` is the size in meters that
// one repeat of the texture covers.
//
// Photo textures live in textures/<folder>/. Poly Haven's "glTF" download
// (2K) contains exactly the files listed: *_diff_2k.jpg, *_nor_gl_2k.jpg,
// *_arm_2k.jpg (AO / roughness / metal). Missing files are skipped and the
// material falls back to its built-in look, so nothing breaks.
// ─────────────────────────────────────────────────────────────────────────────
window.MATERIAL_DEFS = {
  glass_green: {
    kind: "glass",
    // Green float glass, pushed a little greener than real glass so the towers
    // read as green from a distance. The tint filters (multiplies) everything
    // seen through the glass instead of being mixed in like a paint colour.
    tint: [0.60, 0.82, 0.66],      // lower numbers = darker / stronger tint
    roughness: 0.0,                // perfectly smooth: sharp reflections
    ior: 1.52,                     // soda-lime float glass (~4% reflection face-on)
    coating: 1.0,                  // reflective coating layer: 0 = plain glass, 1 = full coating
    coatingIor: 1.9                // coating strength: 1.9 adds ~10% face-on; raise for more mirror-like
  },

  aluminum_light: {
    kind: "metal",
    color: [0.90, 0.91, 0.91],     // near-white aluminum
    roughness: 0.42,               // brushed: reflections present but dulled
    anisotropy: 0.55,
    brushed: { tile: 0.35, level: 0.25 }
  },

  aluminum_dark: {
    kind: "metal",
    color: [0.11, 0.115, 0.12],    // charcoal anodized
    roughness: 0.30,
    anisotropy: 0.6,
    clearCoat: 0.25,               // faint anodic sheen
    brushed: { tile: 0.25, level: 0.45 }
  },

  led_red: {
    kind: "emissive",
    color: [1.0, 0.06, 0.04],
    intensity: 4.0,
    offColor: [0.25, 0.22, 0.22]   // frosted diffuser look when switched off
  },

  // Floorplates and core. (The name is kept because the Rhino exporter assigns
  // it; the colour is no longer off-white.)
  paint_offwhite: {
    kind: "paint",
    hex: "#8A938B",                // green-grey, mid value; edit like any hex colour
    roughness: 0.72,               // eggshell paint: only a faint sheen
    fill: 0.45                     // even light on top and underside so both read the same colour (0 = off)
  },

  // ── City context (models/context.glb, from tools/export_context.py) ──────
  // Kept plain, like an architectural massing model, so the towers stay the focus.
  context_massing: {
    kind: "paint",
    hex: "#C8C5BE",                // light warm grey
    roughness: 0.85
  },

  context_ground: {
    kind: "paint",
    hex: "#9A978F",                // building lots: mid grey paving
    roughness: 0.92
  },

  asphalt: {
    kind: "paint",
    hex: "#3B3C3D",
    roughness: 0.9
  },

  water: {
    kind: "paint",
    hex: "#2F4746",                // dark green-grey; reflections do most of the work
    roughness: 0.06
  },

  walnut_black: {
    kind: "textured",
    folder: "walnut", prefix: "dark_wood",
    tile: 1.2,
    tintColor: [0.62, 0.52, 0.46], // pulls the dark cherry scan toward walnut
    fallbackColor: [0.16, 0.10, 0.07],
    roughness: 0.55,
    clearCoat: 0.35, clearCoatRoughness: 0.35,   // oiled satin finish
    normalLevel: 1.0
  },

  gravel_pea: {
    kind: "textured",
    folder: "gravel", prefix: "clean_pebbles",
    tile: 0.7,                      // scan is 2 m wide; 0.7 m makes ~8-12 mm stones
    height: true,                   // parallax occlusion from the displacement map
    parallaxScale: 0.035,
    fallbackColor: [0.56, 0.54, 0.50],
    roughness: 0.85,
    normalLevel: 1.2
  },

  tezontle_black: {
    kind: "tezontle",
    tile: 1.6,
    roughness: 0.9,
    normalLevel: 1.0
  },

  grass: {
    kind: "textured",
    folder: "grass", prefix: "ground_0009",
    // TextureCan "Grassland (Ground 0009)", CC0. Colour pre-muted to a soft, dry green.
    files: { diff: "textures/grass/ground_0009_color_muted_2k.jpg",
             nor: "textures/grass/ground_0009_normal_opengl_2k.jpg",
             rough: "textures/grass/ground_0009_roughness_2k.jpg" },
    tile: 1.5,
    tintColor: [1.0, 1.0, 1.0],
    fallbackColor: [0.27, 0.33, 0.20],
    roughness: 0.95,
    normalLevel: 0.7,
    variation: true
  },

  concrete: {
    kind: "textured",
    folder: "concrete", prefix: "concrete_floor_03",
    tile: 3.0,
    tintColor: [1.0, 1.0, 1.0],
    fallbackColor: [0.58, 0.57, 0.55],
    roughness: 0.85,
    normalLevel: 0.8,
    variation: true
  }
};

window.MaterialLibrary = (function () {
  const C3 = (a) => new BABYLON.Color3(a[0], a[1], a[2]);

  async function exists(url) {
    try { const r = await fetch(url, { method: "HEAD", cache: "no-store" }); return r.ok; }
    catch (e) { return false; }
  }

  function tex(scene, url, tile) {
    const t = new BABYLON.Texture(url, scene, false, false, BABYLON.Texture.TRILINEAR_SAMPLINGMODE);
    t.uScale = t.vScale = 1 / tile;
    t.anisotropicFilteringLevel = 8;
    return t;
  }

  function image(url) {
    return new Promise((res, rej) => {
      const i = new Image(); i.crossOrigin = "anonymous";
      i.onload = () => res(i); i.onerror = rej; i.src = url;
    });
  }

  // Pack normal (RGB) + height (A) into one texture for parallax occlusion.
  async function normalWithHeight(scene, normalUrl, heightUrl, tile) {
    const [n, h] = await Promise.all([image(normalUrl), image(heightUrl)]);
    const w = n.width, hgt = n.height;
    const cv = document.createElement("canvas"); cv.width = w; cv.height = hgt;
    const cx = cv.getContext("2d");
    cx.drawImage(h, 0, 0, w, hgt);
    const hd = cx.getImageData(0, 0, w, hgt).data;
    cx.drawImage(n, 0, 0, w, hgt);
    const id = cx.getImageData(0, 0, w, hgt);
    for (let i = 0; i < id.data.length; i += 4) id.data[i + 3] = hd[i];
    const t = BABYLON.RawTexture.CreateRGBATexture(new Uint8Array(id.data.buffer), w, hgt, scene, true, false,
      BABYLON.Texture.TRILINEAR_SAMPLINGMODE);
    t.wrapU = t.wrapV = BABYLON.Texture.WRAP_ADDRESSMODE;
    t.uScale = t.vScale = 1 / tile;
    t.anisotropicFilteringLevel = 8;
    return t;
  }

  // Normal maps use the OpenGL convention; this scene is right-handed with
  // non-flipped textures (same setup Babylon's glTF loader uses).
  function normalConvention(m) {
    m.invertNormalMapX = false;
    m.invertNormalMapY = true;
  }

  async function build(name, scene) {
    const d = window.MATERIAL_DEFS[name];
    const m = new BABYLON.PBRMaterial(name, scene);
    m.metallic = 0; m.roughness = 0.6;
    if (!d) { m.albedoColor = new BABYLON.Color3(0.6, 0.6, 0.6); return m; }

    switch (d.kind) {
      case "glass": {
        // Refraction instead of plain transparency: the view through the glass
        // is tinted by the albedo colour, and Fresnel decides how much of each
        // pixel is reflection vs. what's behind. The refraction source (sky or
        // the scene) is set in app.js by the Fast / Accurate toggle.
        m.albedoColor = C3(d.tint);
        m.metallic = 0; m.roughness = d.roughness;
        const ss = m.subSurface;
        ss.isRefractionEnabled = true;
        ss.refractionIntensity = 1;
        ss.indexOfRefraction = d.ior;        // also sets how reflective the surface is
        ss.volumeIndexOfRefraction = 1.0;    // thin pane: the view through isn't bent
        ss.useAlbedoToTintRefraction = true;
        ss.minimumThickness = 0; ss.maxThickness = 0;
        if (d.coating) {
          m.clearCoat.isEnabled = true;
          m.clearCoat.intensity = d.coating;
          m.clearCoat.roughness = 0;
          m.clearCoat.indexOfRefraction = d.coatingIor || 1.9;
        }
        m.environmentIntensity = 1.15;
        m.backFaceCulling = true;
        break;
      }
      case "metal": {
        m.albedoColor = C3(d.color);
        m.metallic = 1; m.roughness = d.roughness;
        if (d.anisotropy) { m.anisotropy.isEnabled = true; m.anisotropy.intensity = d.anisotropy; m.anisotropy.direction = new BABYLON.Vector2(1, 0); }
        if (d.clearCoat) { m.clearCoat.isEnabled = true; m.clearCoat.intensity = d.clearCoat; m.clearCoat.roughness = 0.15; }
        if (d.brushed) {
          const b = window.Procedural.brushedNormal(scene, 512, 7);
          b.uScale = b.vScale = 1 / d.brushed.tile; b.level = d.brushed.level;
          m.bumpTexture = b; normalConvention(m);
        }
        break;
      }
      case "emissive": {
        m.albedoColor = C3(d.offColor);
        m.roughness = 0.35;
        m.emissiveColor = C3(d.color);
        m.emissiveIntensity = d.intensity;
        m._ledDef = d;
        break;
      }
      case "paint": {
        m.albedoColor = d.hex ? BABYLON.Color3.FromHexString(d.hex).toLinearSpace() : C3(d.color);
        m._fill = d.fill || 0;
        m.roughness = d.roughness;
        m.metallic = 0;
        break;
      }
      case "tezontle": {
        const tz = window.Procedural.tezontle(scene, 1024);
        const a = tz.albedo, n = tz.normal;
        a.uScale = a.vScale = n.uScale = n.vScale = 1 / d.tile;
        m.albedoTexture = a; m.bumpTexture = n; n.level = d.normalLevel; normalConvention(m);
        m.roughness = d.roughness;
        // use the alpha height for subtle parallax on the pits
        m.useParallax = true; m.useParallaxOcclusion = true; m.parallaxScaleBias = 0.03;
        break;
      }
      case "textured": {
        const base = `textures/${d.folder}/${d.prefix}`;
        const urls = Object.assign({ diff: `${base}_diff_2k.jpg`, nor: `${base}_nor_gl_2k.jpg`, arm: `${base}_arm_2k.jpg`,
                                     rough: `${base}_rough_2k.jpg`, disp: `${base}_disp_2k.png` }, d.files || {});
        const [hasDiff, hasNor, hasArm, hasRough, hasDisp] = await Promise.all([exists(urls.diff), exists(urls.nor), exists(urls.arm),
                                                                               exists(urls.rough), d.height ? exists(urls.disp) : false]);
        m.roughness = d.roughness;
        if (hasDiff) {
          m.albedoTexture = tex(scene, urls.diff, d.tile);
          m.albedoColor = C3(d.tintColor || [1, 1, 1]);
        } else {
          m.albedoColor = C3(d.fallbackColor);
        }
        if (hasNor) {
          if (d.height && hasDisp) {
            m.bumpTexture = await normalWithHeight(scene, urls.nor, urls.disp, d.tile);
            m.useParallax = true; m.useParallaxOcclusion = true; m.parallaxScaleBias = d.parallaxScale || 0.03;
          } else {
            m.bumpTexture = tex(scene, urls.nor, d.tile);
          }
          m.bumpTexture.level = d.normalLevel || 1; normalConvention(m);
        }
        if (hasArm) {
          m.metallicTexture = tex(scene, urls.arm, d.tile);
          m.useAmbientOcclusionFromMetallicTextureRed = true;
          m.useRoughnessFromMetallicTextureGreen = true;
          m.useMetallnessFromMetallicTextureBlue = true;
          m.metallic = 1; m.roughness = 1;   // multipliers on the map values
        } else if (hasRough) {
          // single-channel roughness map (no AO / metal channels)
          m.metallicTexture = tex(scene, urls.rough, d.tile);
          m.useRoughnessFromMetallicTextureGreen = true;
          m.useMetallnessFromMetallicTextureBlue = false;
          m.useAmbientOcclusionFromMetallicTextureRed = false;
          m.metallic = 0; m.roughness = d.roughnessScale || 1;
        }
        if (d.clearCoat) { m.clearCoat.isEnabled = true; m.clearCoat.intensity = d.clearCoat; m.clearCoat.roughness = d.clearCoatRoughness || 0.3; }
        if (d.variation) {
          // large-scale tonal variation to hide repeats across big areas
          const v = window.Procedural.variation(scene, 256, 5);
          v.uScale = v.vScale = 1 / 60;
          m.ambientTexture = v; m.ambientTextureStrength = 0.6;
        }
        m._textureStatus = { diffuse: hasDiff, normal: hasNor, arm: hasArm || hasRough, height: !!hasDisp };
        break;
      }
    }
    return m;
  }

  return { build };
})();
