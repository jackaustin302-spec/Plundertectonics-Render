// Procedural, seamlessly tiling textures generated in the browser.
// Used for the brushed-metal normal maps and the tezontle rock, and as
// stand-ins for any photo texture that hasn't been downloaded yet.
(function () {
  function rng(seed) {
    let s = seed >>> 0;
    return function () { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
  }

  // Tileable value noise
  function makeNoise(period, seed) {
    const r = rng(seed), g = new Float32Array(period * period);
    for (let i = 0; i < g.length; i++) g[i] = r();
    return function (x, y) {
      const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
      const x0 = ((xi % period) + period) % period, y0 = ((yi % period) + period) % period;
      const x1 = (x0 + 1) % period, y1 = (y0 + 1) % period;
      const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
      const a = g[y0 * period + x0], b = g[y0 * period + x1], c = g[y1 * period + x0], d = g[y1 * period + x1];
      return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
    };
  }

  function fbm(size, octaves, basePeriod, seed) {
    const h = new Float32Array(size * size);
    let amp = 1, total = 0;
    for (let o = 0; o < octaves; o++) {
      const period = basePeriod << o, n = makeNoise(period, seed + o * 97);
      const k = period / size;
      for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) h[y * size + x] += n(x * k, y * k) * amp;
      total += amp; amp *= 0.5;
    }
    for (let i = 0; i < h.length; i++) h[i] /= total;
    return h;
  }

  // Height field -> RGBA normal map (OpenGL convention), height in alpha.
  function heightToNormal(h, size, strength) {
    const out = new Uint8Array(size * size * 4);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const xl = (x - 1 + size) % size, xr = (x + 1) % size, yu = (y - 1 + size) % size, yd = (y + 1) % size;
        const dx = (h[y * size + xr] - h[y * size + xl]) * strength;
        const dy = (h[yd * size + x] - h[yu * size + x]) * strength;
        let nx = -dx, ny = dy, nz = 1;
        const l = Math.hypot(nx, ny, nz); nx /= l; ny /= l; nz /= l;
        const i = (y * size + x) * 4;
        out[i] = (nx * 0.5 + 0.5) * 255; out[i + 1] = (ny * 0.5 + 0.5) * 255; out[i + 2] = (nz * 0.5 + 0.5) * 255;
        out[i + 3] = Math.max(0, Math.min(255, h[y * size + x] * 255));
      }
    }
    return out;
  }

  function raw(scene, data, size, name) {
    const t = BABYLON.RawTexture.CreateRGBATexture(data, size, size, scene, true, false,
      BABYLON.Texture.TRILINEAR_SAMPLINGMODE);
    t.name = name;
    t.wrapU = t.wrapV = BABYLON.Texture.WRAP_ADDRESSMODE;
    t.anisotropicFilteringLevel = 8;
    return t;
  }

  // Fine brushed grain running along U (the long axis of each member).
  function brushedNormal(scene, size, seed) {
    size = size || 512;
    const r = rng(seed || 7);
    const rowNoise = new Float32Array(size);
    for (let y = 0; y < size; y++) rowNoise[y] = r();
    const along = makeNoise(16, (seed || 7) + 3);
    const h = new Float32Array(size * size);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const streak = rowNoise[y] * 0.7 + rowNoise[(y + 1) % size] * 0.3;
        h[y * size + x] = streak * (0.75 + 0.25 * along(x / size * 16, y / size * 512 % 16));
      }
    }
    return raw(scene, heightToNormal(h, size, 1.6), size, "brushedNormal");
  }

  // Tezontle: dark porous volcanic rock with vesicles (gas pockets).
  function tezontle(scene, size) {
    size = size || 1024;
    const base = fbm(size, 6, 4, 1234);
    const fine = fbm(size, 4, 64, 77);
    const h = new Float32Array(size * size);
    for (let i = 0; i < h.length; i++) h[i] = 0.55 + (base[i] - 0.5) * 0.5 + (fine[i] - 0.5) * 0.25;
    const pit = new Float32Array(size * size);
    const r = rng(99);
    const count = Math.floor(size * size / 900);
    for (let c = 0; c < count; c++) {
      const cx = r() * size, cy = r() * size;
      const rad = 1.5 + Math.pow(r(), 3) * 14;
      const depth = 0.25 + r() * 0.45;
      const R = Math.ceil(rad);
      for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) {
        const d = Math.hypot(dx, dy) / rad;
        if (d > 1) continue;
        const x = ((Math.floor(cx + dx) % size) + size) % size, y = ((Math.floor(cy + dy) % size) + size) % size;
        const v = depth * Math.sqrt(1 - d * d);
        const i = y * size + x;
        if (v > pit[i]) pit[i] = v;
      }
    }
    for (let i = 0; i < h.length; i++) h[i] = Math.max(0, h[i] - pit[i]);
    const normal = raw(scene, heightToNormal(h, size, 9.0), size, "tezontleNormal");

    const tint = fbm(size, 4, 3, 555);
    const alb = new Uint8Array(size * size * 4);
    for (let i = 0; i < h.length; i++) {
      const p = pit[i] > 0 ? 0.45 : 1.0;
      const t = tint[i];
      // charcoal black with faint oxidised red-brown patches typical of tezontle
      const rC = (0.085 + 0.06 * Math.max(0, t - 0.5) * 2 + fine[i] * 0.03) * p;
      const gC = (0.075 + fine[i] * 0.025) * p;
      const bC = (0.072 + fine[i] * 0.025) * p;
      alb[i * 4] = Math.pow(rC, 1 / 2.2) * 255; alb[i * 4 + 1] = Math.pow(gC, 1 / 2.2) * 255;
      alb[i * 4 + 2] = Math.pow(bC, 1 / 2.2) * 255; alb[i * 4 + 3] = 255;
    }
    const albedo = raw(scene, alb, size, "tezontleAlbedo");
    return { albedo, normal };
  }

  // Soft surface variation, used to break up tiling on large flat materials.
  function variation(scene, size, seed) {
    size = size || 256;
    const h = fbm(size, 4, 2, seed || 5);
    const d = new Uint8Array(size * size * 4);
    for (let i = 0; i < h.length; i++) {
      const v = 200 + (h[i] - 0.5) * 110;
      d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = v; d[i * 4 + 3] = 255;
    }
    return raw(scene, d, size, "variation");
  }

  window.Procedural = { brushedNormal, tezontle, variation };
})();
