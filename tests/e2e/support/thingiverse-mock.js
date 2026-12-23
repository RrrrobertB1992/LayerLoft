// A stand-in for Thingiverse's API, for the Add from link tests (npm test and the
// browser tests). LayerLoft talks to it when THINGIVERSE_API_URL points here, so no
// test ever calls the real Thingiverse. The model and pictures are drawn by this file.
const http = require('http');

// A 20 mm cube, with its own name so its hash differs from every other test model.
const V = [[0, 0, 0], [20, 0, 0], [20, 20, 0], [0, 20, 0], [0, 0, 20], [20, 0, 20], [20, 20, 20], [0, 20, 20]];
const F = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]];
function cubeStl(name) {
  const lines = [`solid ${name}`];
  for (const f of F) {
    lines.push('  facet normal 0 0 0', '    outer loop');
    for (const i of f) lines.push(`      vertex ${V[i].join(' ')}`);
    lines.push('    endloop', '  endfacet');
  }
  lines.push(`endsolid ${name}`);
  return lines.join('\n') + '\n';
}

// A valid 1x1 PNG.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

const CLIP_STL = cubeStl('thingiverse_cable_clip');
const SPARE_STL = cubeStl('thingiverse_spare_part');
const TOKEN = 'mock-thingiverse-app-token-1234';

// What the bot check in front of Thingiverse sends instead of the API's answer: a 403
// HTML page marked cf-mitigated: challenge (Cloudflare documents that header for its
// challenge pages). Trimmed; the real page also carries a script that a browser runs.
const BOT_CHECK_HEADERS = { 'Content-Type': 'text/html; charset=UTF-8', 'cf-mitigated': 'challenge', Server: 'cloudflare', 'Cache-Control': 'private, max-age=0, no-store, no-cache, must-revalidate' };
const BOT_CHECK_PAGE = '<!DOCTYPE html><html lang="en-US"><head><title>Just a moment...</title><meta http-equiv="refresh" content="390"></head><body><div class="main-wrapper" role="main"><div class="main-content"><noscript><div class="h2"><span id="challenge-error-text">Enable JavaScript and cookies to continue</span></div></noscript></div></div></body></html>';
// The names of generic HTTP clients that the bot check turns away, like Node's own fetch.
const GENERIC_CLIENTS = /^(node|undici|python-requests|python-httpx|axios|curl|wget)\b/i;

/**
 * Starts the stand-in on port (0 for any free one). Returns { url, token, requests, close }.
 * requests lists every request: { method, path, authorization, userAgent }.
 *
 * Things:
 *   4242  Cable Clip: an STL (through a redirect), a second STL whose API download is
 *         gone but has a direct_url, a .txt, a .skp and an .exe.stl that are skipped,
 *         two pictures (the second is the main one) and two tags
 *   4040  not found        5050  private          6060  files only for signed-in people
 *   7070  only .skp files  8080  a download that is sent on to a plain-http address
 *   9090  refused by Thingiverse with its own JSON reason
 *   9191  always stopped by the bot check (as when the server's address is blocked)
 * Any request with no User-Agent or a generic client's one (such as Node's "node") gets
 * the bot check's page, as the real API does, whatever it asks for.
 * /cdn/huge.stl is a file of bigBytes bytes, sent without its size, for the size limit.
 */
function startThingiverseMock({ port = 0, token = TOKEN, bigBytes = 0 } = {}) {
  const requests = [];
  let base = '';

  const thing = (id, extra = {}) => ({
    id: Number(id),
    name: 'Cable Clip',
    public_url: `https://www.thingiverse.com/thing:${id}`,
    creator: { id: 7, name: 'maker_jo', first_name: 'Jo', last_name: 'Maker' },
    license: 'Creative Commons - Attribution',
    description: 'A clip for cables.',
    description_html: '<p>A clip for <b>cables</b> &amp; wires.</p><script>alert("x")</script><ul><li>Fits 5 mm</li></ul><p>See the <a href="https://example.com/guide">guide</a>.</p><img src="https://example.com/track.png">',
    instructions_html: '<p>Print with 0.2 mm layers.</p>',
    details_parts: [{ type: 'summary', name: 'Summary', data: ['x'] }, { type: 'tips', name: 'Post-Printing', data: [{ body: '<p>Sand the <b>edges</b>.</p>' }, 'https://example.com/after.png'] }],
    default_image: { id: 2 },
    is_private: false,
    is_published: true,
    ...extra
  });
  const file = (id, name, path, size) => ({ id, name, size, _path: path });
  const files = {
    4242: [
      file(101, 'cable_clip.stl', '/cdn/cable_clip.stl', CLIP_STL.length),
      file(102, 'notes.txt', '/cdn/notes.txt', 20),
      file(103, 'cable_clip.skp', '/cdn/cable_clip.skp', 10),
      file(104, 'setup.exe.stl', '/cdn/cable_clip.stl', 10),
      // Its API download is gone; LayerLoft falls back to the file host's address.
      { ...file(105, 'spare_part.stl', null, SPARE_STL.length), _direct: '/cdn/spare_part.stl' }
    ],
    7070: [file(701, 'design.skp', '/cdn/cable_clip.skp', 10)],
    8080: [file(801, 'plain.stl', 'http://127.0.0.1:9/plain.stl', 10)]
  };
  const images = id => [
    { id: 1, name: 'side.png', sizes: [{ type: 'thumb', size: 'small', url: `${base}/cdn/side_small.png` }, { type: 'display', size: 'large', url: `${base}/cdn/side.png` }] },
    { id: 2, name: 'main.png', sizes: [{ type: 'display', size: 'large', url: `${base}/cdn/main.png` }] }
  ];
  const tags = [{ name: 'cable', tag: 'cable' }, { name: 'organizer', tag: 'organizer' }];

  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://mock');
    const userAgent = req.headers['user-agent'] || '';
    requests.push({ method: req.method, path: url.pathname, authorization: req.headers.authorization || null, userAgent });
    const json = (status, body) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };

    if (!userAgent || GENERIC_CLIENTS.test(userAgent) || /^\/things\/9191(\/|$)/.test(url.pathname)) {
      res.writeHead(403, BOT_CHECK_HEADERS);
      return res.end(BOT_CHECK_PAGE);
    }

    // The "file host": no token needed, like Thingiverse's CDN.
    if (url.pathname === '/cdn/cable_clip.stl') { res.writeHead(200, { 'Content-Type': 'model/stl' }); return res.end(CLIP_STL); }
    if (url.pathname === '/cdn/spare_part.stl') { res.writeHead(200); return res.end(SPARE_STL); }
    if (url.pathname === '/cdn/notes.txt') { res.writeHead(200); return res.end('Print it in PETG.\n'); }
    if (url.pathname === '/cdn/cable_clip.skp') { res.writeHead(200); return res.end('not a model'); }
    if (/^\/cdn\/(side|side_small|main)\.png$/.test(url.pathname)) { res.writeHead(200, { 'Content-Type': 'image/png' }); return res.end(PNG); }
    if (url.pathname === '/cdn/huge.stl') {
      // No Content-Length: LayerLoft must stop counting itself.
      res.writeHead(200);
      return res.end(Buffer.alloc(bigBytes, 0x20));
    }

    if (req.headers.authorization !== `Bearer ${token}`) return json(401, { error: 'Unauthorized' });

    let m = /^\/files\/(\d+)\/download$/.exec(url.pathname);
    if (m) {
      const f = Object.values(files).flat().find(x => String(x.id) === m[1]);
      if (!f || !f._path) return json(404, { error: 'Not Found' });
      res.writeHead(302, { Location: f._path });
      return res.end();
    }
    m = /^\/things\/(\d+)(?:\/(files|images|tags))?$/.exec(url.pathname);
    if (!m) return json(404, { error: 'Not Found' });
    const [, id, part] = m;
    if (id === '4040') return json(404, { error: 'Not Found' });
    if (id === '5050' && !part) return json(200, thing(id, { is_private: true }));
    if (id === '6060' && part === 'files') return json(403, { error: 'Forbidden' });
    if (id === '9090') return json(403, { error: 'This thing is only visible to its creator' });
    if (!['4242', '6060', '7070', '8080'].includes(id)) return json(404, { error: 'Not Found' });
    if (!part) return json(200, thing(id, id === '4242' ? {} : { name: `Thing ${id}` }));
    if (part === 'files') {
      return json(200, (files[id] || []).map(({ _path, _direct, ...f }) => ({
        ...f, download_url: `${base}/files/${f.id}/download`, ...(_direct ? { direct_url: base + _direct } : {})
      })));
    }
    if (part === 'images') return json(200, id === '4242' ? images(id) : []);
    return json(200, id === '4242' ? tags : []);
  });

  return new Promise((resolve, reject) => {
    server.on('error', reject);
    server.listen(port, '127.0.0.1', () => {
      base = `http://127.0.0.1:${server.address().port}`;
      resolve({
        url: base,
        token,
        requests,
        stl: CLIP_STL,
        spareStl: SPARE_STL,
        close: () => new Promise(r => server.close(() => r()))
      });
    });
  });
}

module.exports = { startThingiverseMock, MOCK_TOKEN: TOKEN };
