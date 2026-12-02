// STEP loader. Classic worker: occt-import-js is an Emscripten UMD script,
// so it loads with importScripts (not as an ES module).
/* global occtimportjs */
importScripts('../vendor/occt/occt-import-js.js');

let occtPromise = null;

/** Start the WASM module once and keep it. */
function getOcct() {
  if (!occtPromise) {
    occtPromise = occtimportjs({
      locateFile: (path) => '../vendor/occt/' + path,
    });
  }
  return occtPromise;
}

/**
 * Find the length unit in the STEP text. Returns occt-import-js unit and a short label.
 * @param {Uint8Array} bytes
 */
function detectUnit(bytes) {
  // Units are near the start or the end of DATA. Read a sample of both ends.
  const dec = new TextDecoder('latin1');
  const n = bytes.length;
  const head = dec.decode(bytes.subarray(0, Math.min(n, 4_000_000)));
  const tail = n > 4_000_000 ? dec.decode(bytes.subarray(Math.max(0, n - 4_000_000))) : '';
  const text = (head + tail).toUpperCase().replace(/\s+/g, '');
  // Conversion based units: INCH, FOOT.
  const conv = /CONVERSION_BASED_UNIT\('([A-Z]+)'/.exec(text);
  if (conv && /LENGTH_UNIT/.test(text)) {
    const name = conv[1];
    if (name.startsWith('INCH')) return { occt: 'inch', label: 'in' };
    if (name.startsWith('FOOT') || name.startsWith('FEET')) return { occt: 'foot', label: 'ft' };
  }
  // SI unit with LENGTH_UNIT in the same entity.
  const re = /\(LENGTH_UNIT\(\)NAMED_UNIT\(\*\)SI_UNIT\(([^,]*),\.METRE\.\)\)|SI_UNIT\(([^,]*),\.METRE\.\)/g;
  const m = re.exec(text);
  if (m) {
    const pre = (m[1] || m[2] || '').replace(/\./g, '');
    if (pre === 'MILLI') return { occt: 'millimeter', label: 'mm' };
    if (pre === 'CENTI') return { occt: 'centimeter', label: 'cm' };
    if (pre === '$' || pre === '') return { occt: 'meter', label: 'm' };
  }
  return { occt: 'millimeter', label: 'mm (assumed)' };
}

self.onmessage = async (ev) => {
  const { id, buffer, fileName, quality } = ev.data;
  // Mesh quality: smaller deflection = more triangles = smoother fillets.
  const Q = { draft: [0.002, 0.5], normal: [0.0008, 0.3], fine: [0.0003, 0.15] }[quality] || [0.0008, 0.3];
  const post = (msg, transfer) => self.postMessage({ id, ...msg }, transfer || []);
  try {
    const bytes = new Uint8Array(buffer);
    const head = new TextDecoder('latin1').decode(bytes.subarray(0, 200));
    if (!/ISO-10303-21/.test(head)) {
      throw new Error('This is not a STEP file (no ISO-10303-21 header).');
    }
    post({ type: 'progress', stage: 'Starting OpenCascade…', pct: 10 });
    const occt = await getOcct();
    const unit = detectUnit(bytes);
    post({ type: 'progress', stage: 'Reading and meshing STEP…', pct: 30 });
    const t0 = performance.now();
    const result = occt.ReadStepFile(bytes, {
      linearUnit: unit.occt,
      linearDeflectionType: 'bounding_box_ratio',
      linearDeflection: Q[0],
      angularDeflection: Q[1],
    });
    if (!result || !result.success) throw new Error('OpenCascade could not read this STEP file.');
    if (!result.meshes || result.meshes.length === 0) throw new Error('The file has no solid bodies with geometry.');
    post({ type: 'progress', stage: 'Preparing meshes…', pct: 85 });

    // Typed arrays, sent without copy.
    const transfer = [];
    const meshes = result.meshes.map((m) => {
      const position = new Float32Array(m.attributes.position.array);
      const normal = m.attributes.normal ? new Float32Array(m.attributes.normal.array) : null;
      const index = new Uint32Array(m.index.array);
      transfer.push(position.buffer, index.buffer);
      if (normal) transfer.push(normal.buffer);
      return {
        name: m.name || '',
        color: m.color || null,
        position, normal, index,
        brepFaces: (m.brep_faces || []).map((f) => ({ first: f.first, last: f.last })),
      };
    });
    const strip = (n) => ({ name: n.name || '', meshes: n.meshes || [], children: (n.children || []).map(strip) });
    post({
      type: 'done', fileName, units: unit.label, occtUnit: unit.occt,
      seconds: (performance.now() - t0) / 1000, root: strip(result.root), meshes,
    }, transfer);
  } catch (err) {
    post({ type: 'error', message: String((err && err.message) || err) });
  }
};
