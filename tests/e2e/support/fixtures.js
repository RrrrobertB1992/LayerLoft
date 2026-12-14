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

function threeMf(variant) {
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
    `<resources><object id="1" type="model"><mesh><vertices>${vertices}</vertices><triangles>${triangles}</triangles></mesh></object></resources>` +
    '<build><item objectid="1"/></build></model>'));
  if (variant) zip.addFile('Metadata/variant.txt', Buffer.from(variant));
  return zip.toBuffer();
}

function zipPack(variant) {
  const zip = new AdmZip();
  zip.addFile('zip-cube.stl', Buffer.from(stl(`zip-cube${variant ? '-' + variant : ''}`)));
  zip.addFile('readme.txt', Buffer.from('A cube inside a ZIP, for LayerLoft\'s browser tests.\n'));
  return zip.toBuffer();
}

// Each maker takes the variant, so a variant has different bytes.
const MAKERS = {
  'cube.stl': variant => stl(`cube${variant ? '-' + variant : ''}`),
  'cube.3mf': variant => threeMf(variant),
  'cube.obj': variant => obj('cube.mtl', variant),
  'cube.mtl': () => MTL,
  'cube-pack.zip': variant => zipPack(variant)
};

/**
 * Path of a sample file, made the first time it is asked for. A variant gives a
 * copy with different bytes, because LayerLoft finds duplicate models by hash.
 * The .mtl has no variants: an OBJ names it as cube.mtl.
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

module.exports = { fixture, FIXTURE_DIR };
