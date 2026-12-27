// Tiny sample models for the browser tests. They are made here, in a temporary
// folder, instead of being committed: a cube in each format LayerLoft shows, a few
// hundred bytes each. They are drawn by this file, so there is no outside source
// or license to record.
const fs = require('fs');
const os = require('os');
const path = require('path');
const AdmZip = require('adm-zip');

const FIXTURE_DIR = path.join(os.tmpdir(), 'layerloft-e2e-fixtures');

// A 20 mm cube: 8 corners, 12 triangles.
const V = [[0, 0, 0], [20, 0, 0], [20, 20, 0], [0, 20, 0], [0, 0, 20], [20, 0, 20], [20, 20, 20], [0, 20, 20]];
const F = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]];

function stl(name) {
  const lines = [`solid ${name}`];
  for (const f of F) {
    lines.push('  facet normal 0 0 0', '    outer loop');
    for (const i of f) lines.push(`      vertex ${V[i].join(' ')}`);
    lines.push('    endloop', '  endfacet');
  }
  lines.push(`endsolid ${name}`);
  return lines.join('\n') + '\n';
}

function obj(mtlName, variant) {
  return [
    `# ${variant || 'cube'}`,
    `mtllib ${mtlName}`,
    'o cube',
    ...V.map(v => `v ${v.join(' ')}`),
    'usemtl red',
    ...F.map(f => `f ${f.map(i => i + 1).join(' ')}`)
  ].join('\n') + '\n';
}

const MTL = 'newmtl red\nKd 0.9 0.1 0.1\n';

function threeMf(variant, picture = false, info = false) {
  const zip = new AdmZip();
  zip.addFile('[Content_Types].xml', Buffer.from(
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/>' +
    '</Types>'));
  zip.addFile('_rels/.rels', Buffer.from(
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>' +
    '</Relationships>'));
  const vertices = V.map(v => `<vertex x="${v[0]}" y="${v[1]}" z="${v[2]}"/>`).join('');
  const triangles = F.map(f => `<triangle v1="${f[0]}" v2="${f[1]}" v3="${f[2]}"/>`).join('');
  zip.addFile('3D/3dmodel.model', Buffer.from(
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">' +
    (info ? '<metadata name="Title">E2E Info Cube</metadata><metadata name="Designer">E2E Maker</metadata>' : '') +
    `<resources><object id="1" type="model"><mesh><vertices>${vertices}</vertices><triangles>${triangles}</triangles></mesh></object></resources>` +
    '<build><item objectid="1"/></build></model>'));
  if (variant) zip.addFile('Metadata/variant.txt', Buffer.from(variant));
  // A slicer's plate picture: a 1x1 PNG, where PrusaSlicer and OrcaSlicer put it.
  if (picture) zip.addFile('Metadata/thumbnail.png', Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'));
  // A project picture, where Bambu Studio and OrcaSlicer keep the model's photos.
  if (info) zip.addFile('Auxiliaries/Model Pictures/photo.png', Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'));
  return zip.toBuffer();
}

// An OrcaSlicer-style project: the cube in 3D/Objects/, split in two parts that print
// with two filaments (yellow and black), as OrcaSlicer and Bambu Studio save it.
function slicerProject(variant) {
  const zip = new AdmZip();
  const NS = 'xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02" xmlns:p="http://schemas.microsoft.com/3dmanufacturing/production/2015/06"';
  zip.addFile('[Content_Types].xml', Buffer.from(
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/>' +
    '</Types>'));
  zip.addFile('_rels/.rels', Buffer.from(
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>' +
    '</Relationships>'));
  const vertices = V.map(v => `<vertex x="${v[0]}" y="${v[1]}" z="${v[2]}"/>`).join('');
  const half = list => list.map(f => `<triangle v1="${f[0]}" v2="${f[1]}" v3="${f[2]}"/>`).join('');
  const mesh = list => `<mesh><vertices>${vertices}</vertices><triangles>${half(list)}</triangles></mesh>`;
  zip.addFile('3D/3dmodel.model', Buffer.from(
    `<?xml version="1.0" encoding="UTF-8"?>\n<model unit="millimeter" ${NS} requiredextensions="p"><resources>` +
    '<object id="3" type="model"><components><component p:path="/3D/Objects/cube.model" objectid="1"/><component p:path="/3D/Objects/cube.model" objectid="2"/></components></object>' +
    '</resources><build><item objectid="3"/></build></model>'));
  zip.addFile('3D/Objects/cube.model', Buffer.from(
    `<?xml version="1.0" encoding="UTF-8"?>\n<model unit="millimeter" ${NS}><resources>` +
    `<object id="1" type="model">${mesh(F.slice(0, 6))}</object><object id="2" type="model">${mesh(F.slice(6))}</object>` +
    '</resources><build/></model>'));
  zip.addFile('Metadata/model_settings.config', Buffer.from(
    '<?xml version="1.0" encoding="UTF-8"?>\n<config><object id="3"><metadata key="name" value="Two color cube"/><metadata key="extruder" value="1"/>' +
    '<part id="1" subtype="normal_part"><metadata key="name" value="Bottom"/></part>' +
    '<part id="2" subtype="normal_part"><metadata key="name" value="Top"/><metadata key="extruder" value="2"/></part></object></config>'));
  zip.addFile('Metadata/project_settings.config', Buffer.from(JSON.stringify({ filament_colour: ['#FFC200', '#000000'] })));
  if (variant) zip.addFile('Metadata/variant.txt', Buffer.from(variant));
  return zip.toBuffer();
}

function zipPack(variant) {
  const zip = new AdmZip();
  zip.addFile('zip-cube.stl', Buffer.from(stl(`zip-cube${variant ? '-' + variant : ''}`)));
  zip.addFile('readme.txt', Buffer.from('A cube inside a ZIP, for LayerLoft\'s browser tests.\n'));
  return zip.toBuffer();
}

// The same cube as AMF: Z-up millimetres, colored orange.
function amf(variant) {
  return '<?xml version="1.0" encoding="UTF-8"?>\n' +
    `<amf unit="millimeter"><metadata type="name">${variant || 'cube'}</metadata>` +
    '<object id="0"><mesh><vertices>' +
    V.map(v => `<vertex><coordinates><x>${v[0]}</x><y>${v[1]}</y><z>${v[2]}</z></coordinates></vertex>`).join('') +
    '</vertices><volume><color><r>1</r><g>0.5</g><b>0</b></color>' +
    F.map(f => `<triangle><v1>${f[0]}</v1><v2>${f[1]}</v2><v3>${f[2]}</v3></triangle>`).join('') +
    '</volume></mesh></object></amf>\n';
}

// The cube's mesh data for glTF: Y-up metres, 8 corners then 36 indices.
function gltfBin() {
  const positions = Buffer.alloc(V.length * 12);
  // glTF is Y-up: the cube's Z (height) becomes Y, and Y becomes -Z.
  V.forEach((v, i) => {
    positions.writeFloatLE(v[0] / 1000, i * 12);
    positions.writeFloatLE(v[2] / 1000, i * 12 + 4);
    positions.writeFloatLE(-v[1] / 1000, i * 12 + 8);
  });
  const indices = Buffer.alloc(F.length * 3 * 2);
  F.flat().forEach((n, i) => indices.writeUInt16LE(n, i * 2));
  return Buffer.concat([positions, indices]);
}

function gltfJson(variant, binUri) {
  const bin = gltfBin();
  return {
    asset: { version: '2.0', generator: `LayerLoft browser tests${variant ? ' ' + variant : ''}` },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0, name: 'cube' }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1, material: 0 }] }],
    materials: [{ pbrMetallicRoughness: { baseColorFactor: [0.2, 0.6, 1, 1] } }],
    buffers: [binUri ? { uri: binUri, byteLength: bin.length } : { byteLength: bin.length }],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: V.length * 12, target: 34962 },
      { buffer: 0, byteOffset: V.length * 12, byteLength: F.length * 6, target: 34963 }
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, count: V.length, type: 'VEC3', min: [0, 0, -0.02], max: [0.02, 0.02, 0] },
      { bufferView: 1, componentType: 5123, count: F.length * 3, type: 'SCALAR' }
    ]
  };
}

// A .gltf that keeps its mesh in cube.bin, next to it.
function gltf(variant) {
  return JSON.stringify(gltfJson(variant, 'cube.bin'), null, 1) + '\n';
}

// A .glb: the same JSON and mesh data in one file.
function glb(variant) {
  const pad = (buf, byte) => Buffer.concat([buf, Buffer.alloc((4 - (buf.length % 4)) % 4, byte)]);
  const json = pad(Buffer.from(JSON.stringify(gltfJson(variant, null))), 0x20);
  const bin = pad(gltfBin(), 0);
  const header = Buffer.alloc(12);
  header.write('glTF', 0, 'ascii');
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(12 + 8 + json.length + 8 + bin.length, 8);
  const chunk = (data, type) => {
    const head = Buffer.alloc(8);
    head.writeUInt32LE(data.length, 0);
    head.writeUInt32LE(type, 4);
    return Buffer.concat([head, data]);
  };
  return Buffer.concat([header, chunk(json, 0x4E4F534A), chunk(bin, 0x004E4942)]);
}

// The cube as a PLY mesh with a color on every corner.
function ply(variant) {
  return [
    'ply', 'format ascii 1.0', `comment ${variant || 'cube'}`,
    `element vertex ${V.length}`, 'property float x', 'property float y', 'property float z',
    'property uchar red', 'property uchar green', 'property uchar blue',
    `element face ${F.length}`, 'property list uchar int vertex_indices', 'end_header',
    ...V.map(v => `${v.join(' ')} 40 200 80`),
    ...F.map(f => `3 ${f.join(' ')}`)
  ].join('\n') + '\n';
}

// A PLY with only points (no faces), like a 3D scan.
function plyCloud(variant) {
  const points = [];
  for (let x = 0; x <= 20; x += 5) for (let y = 0; y <= 20; y += 5) for (let z = 0; z <= 20; z += 5) points.push([x, y, z]);
  return [
    'ply', 'format ascii 1.0', `comment ${variant || 'cloud'}`,
    `element vertex ${points.length}`, 'property float x', 'property float y', 'property float z', 'end_header',
    ...points.map(p => p.join(' '))
  ].join('\n') + '\n';
}

// The cube as a STEP solid (a box with 6 flat faces), in millimetres.
function step(variant) {
  const lines = [];
  let n = 0;
  const add = text => { n += 1; lines.push(`#${n}=${text};`); return `#${n}`; };
  const num = x => (Number.isInteger(x) ? `${x}.` : String(x));
  const pt = p => add(`CARTESIAN_POINT('',(${p.map(num).join(',')}))`);
  const dir = d => add(`DIRECTION('',(${d.map(num).join(',')}))`);

  const lengthUnit = add('(LENGTH_UNIT()NAMED_UNIT(*)SI_UNIT(.MILLI.,.METRE.))');
  const angleUnit = add('(NAMED_UNIT(*)PLANE_ANGLE_UNIT()SI_UNIT($,.RADIAN.))');
  const solidUnit = add('(NAMED_UNIT(*)SOLID_ANGLE_UNIT()SI_UNIT($,.STERADIAN.))');
  const uncertainty = add(`UNCERTAINTY_MEASURE_WITH_UNIT(LENGTH_MEASURE(1.E-07),${lengthUnit},'distance_accuracy_value','')`);
  const context = add(`(GEOMETRIC_REPRESENTATION_CONTEXT(3)GLOBAL_UNCERTAINTY_ASSIGNED_CONTEXT((${uncertainty}))GLOBAL_UNIT_ASSIGNED_CONTEXT((${lengthUnit},${angleUnit},${solidUnit}))REPRESENTATION_CONTEXT('',''))`);

  const vertices = V.map(v => add(`VERTEX_POINT('',${pt(v)})`));
  const edges = new Map();
  const edgeOf = (a, b) => {
    const lo = Math.min(a, b);
    const hi = Math.max(a, b);
    const key = `${lo}-${hi}`;
    if (!edges.has(key)) {
      const d = V[hi].map((c, i) => c - V[lo][i]);
      const len = Math.hypot(...d);
      const line = add(`LINE('',${pt(V[lo])},${add(`VECTOR('',${dir(d.map(c => c / len))},${num(len)})`)})`);
      edges.set(key, add(`EDGE_CURVE('',${vertices[lo]},${vertices[hi]},${line},.T.)`));
    }
    return { edge: edges.get(key), forward: a === lo };
  };
  // Each face's corners, counterclockwise seen from outside, and its outward normal.
  const QUADS = [
    [[0, 3, 2, 1], [0, 0, -1], [1, 0, 0]], [[4, 5, 6, 7], [0, 0, 1], [1, 0, 0]],
    [[0, 1, 5, 4], [0, -1, 0], [1, 0, 0]], [[1, 2, 6, 5], [1, 0, 0], [0, 1, 0]],
    [[2, 3, 7, 6], [0, 1, 0], [-1, 0, 0]], [[3, 0, 4, 7], [-1, 0, 0], [0, -1, 0]]
  ];
  const faces = QUADS.map(([quad, normal, ref]) => {
    const oriented = quad.map((a, i) => {
      const { edge, forward } = edgeOf(a, quad[(i + 1) % 4]);
      return add(`ORIENTED_EDGE('',*,*,${edge},${forward ? '.T.' : '.F.'})`);
    });
    const loop = add(`EDGE_LOOP('',(${oriented.join(',')}))`);
    const bound = add(`FACE_OUTER_BOUND('',${loop},.T.)`);
    const plane = add(`PLANE('',${add(`AXIS2_PLACEMENT_3D('',${pt(V[quad[0]])},${dir(normal)},${dir(ref)})`)})`);
    return add(`ADVANCED_FACE('',(${bound}),${plane},.T.)`);
  });
  const shell = add(`CLOSED_SHELL('',(${faces.join(',')}))`);
  const solid = add(`MANIFOLD_SOLID_BREP('${variant || 'cube'}',${shell})`);
  const origin = add(`AXIS2_PLACEMENT_3D('',${pt([0, 0, 0])},${dir([0, 0, 1])},${dir([1, 0, 0])})`);
  const shapeRep = add(`ADVANCED_BREP_SHAPE_REPRESENTATION('',(${origin},${solid}),${context})`);

  const appContext = add(`APPLICATION_CONTEXT('automotive design')`);
  add(`APPLICATION_PROTOCOL_DEFINITION('international standard','automotive_design',2000,${appContext})`);
  const productContext = add(`PRODUCT_CONTEXT('',${appContext},'mechanical')`);
  const product = add(`PRODUCT('cube','cube','',(${productContext}))`);
  const formation = add(`PRODUCT_DEFINITION_FORMATION('','',${product})`);
  const defContext = add(`PRODUCT_DEFINITION_CONTEXT('part definition',${appContext},'design')`);
  const definition = add(`PRODUCT_DEFINITION('design','',${formation},${defContext})`);
  const defShape = add(`PRODUCT_DEFINITION_SHAPE('','',${definition})`);
  add(`SHAPE_DEFINITION_REPRESENTATION(${defShape},${shapeRep})`);

  return [
    'ISO-10303-21;', 'HEADER;',
    `FILE_DESCRIPTION(('LayerLoft browser test cube${variant ? ' ' + variant : ''}'),'2;1');`,
    "FILE_NAME('cube.step','2026-01-01T00:00:00',(''),(''),'','','');",
    "FILE_SCHEMA(('AUTOMOTIVE_DESIGN { 1 0 10303 214 1 1 1 1 }'));", 'ENDSEC;', 'DATA;',
    ...lines, 'ENDSEC;', 'END-ISO-10303-21;'
  ].join('\n') + '\n';
}

// Each maker takes the variant, so a variant has different bytes.
const MAKERS = {
  'cube.stl': variant => stl(`cube${variant ? '-' + variant : ''}`),
  'cube.3mf': variant => threeMf(variant),
  'cube-picture.3mf': variant => threeMf(variant, true),
  'cube-info.3mf': variant => threeMf(variant, false, true),
  'cube-colors.3mf': variant => slicerProject(variant),
  'cube.obj': variant => obj('cube.mtl', variant),
  'cube.mtl': () => MTL,
  'cube-pack.zip': variant => zipPack(variant),
  'cube.amf': variant => amf(variant),
  'cube.glb': variant => glb(variant),
  'cube.gltf': variant => gltf(variant),
  'cube.bin': () => gltfBin(),
  'cube.ply': variant => ply(variant),
  'cloud.ply': variant => plyCloud(variant),
  'cube.step': variant => step(variant)
};

/**
 * Path of a sample file, made the first time it is asked for. A variant gives a
 * copy with different bytes, because LayerLoft finds duplicate models by hash.
 * The .mtl and .bin have no variants: an OBJ names its .mtl as cube.mtl, and a
 * .gltf names its mesh data as cube.bin.
 */
function fixture(name, variant = '') {
  fs.mkdirSync(FIXTURE_DIR, { recursive: true });
  const ext = path.extname(name);
  const fileName = variant ? `${path.basename(name, ext)}-${variant}${ext}` : name;
  const file = path.join(FIXTURE_DIR, fileName);
  if (!fs.existsSync(file)) {
    fs.writeFileSync(file, MAKERS[name](variant));
  }
  return file;
}

module.exports = { fixture, FIXTURE_DIR, MAKERS };
