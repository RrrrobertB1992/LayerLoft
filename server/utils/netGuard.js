// Addresses on the local network are the Owner's alone (issue #67). A printer's
// Moonraker address and an Ollama address are typed by each account, and LayerLoft's
// server connects to them, from inside the Owner's home network. So for everyone but
// the Owner, admins included, LayerLoft refuses an address on the local network: a
// private, loopback, link-local or Tailscale (100.64.0.0/10) address, or another kind
// that isn't a public internet address, also when a name leads to one. It is checked
// when the address is saved and again when LayerLoft connects, on the address the
// connection really uses, so a name that changes what it leads to can't get around it.
const net = require('net');
const dns = require('dns');
const http = require('http');
const https = require('https');

const NOT_PUBLIC = new net.BlockList();
for (const [range, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24],
  ['224.0.0.0', 4], ['240.0.0.0', 4]
]) NOT_PUBLIC.addSubnet(range, bits, 'ipv4');
for (const [range, bits] of [
  ['::', 128], ['::1', 128], ['64:ff9b::', 96], ['100::', 64], ['2001:db8::', 32],
  ['fc00::', 7], ['fe80::', 10], ['ff00::', 8]
]) NOT_PUBLIC.addSubnet(range, bits, 'ipv6');

/** Whether an IP address is on the local network or otherwise not a public internet address. */
function isLocalIp(ip) {
  const address = String(ip || '').replace(/^\[|\]$/g, '').replace(/%.*$/, '');
  const kind = net.isIP(address);
  if (!kind) return true; // not an address at all: never treated as public
  // An IPv4 address written as IPv6 (::ffff:...) is never sent on as a public one.
  if (kind === 6 && /^::ffff:/i.test(address)) return true;
  return NOT_PUBLIC.check(address, kind === 6 ? 'ipv6' : 'ipv4');
}

/** Names that always mean this computer or the local network. */
function isLocalName(host) {
  const h = String(host || '').toLowerCase().replace(/\.$/, '');
  return h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal') || h.endsWith('.lan') || h.endsWith('.home.arpa') || !h.includes('.');
}

class LocalAddressError extends Error {
  constructor(host) {
    super(`only the Owner can use an address on the local network (${host}); use a public address`);
    this.code = 'ELOCALADDRESS';
    this.status = 400;
  }
}

function hostOf(url) {
  try { return new URL(url).hostname.replace(/^\[|\]$/g, ''); } catch (e) { return ''; }
}

/**
 * Checks an address someone typed, before it is saved. Throws a LocalAddressError when
 * it is on the local network and `allowLocal` is false. A name that can't be looked up
 * now is let through: the check when LayerLoft connects still applies.
 */
async function checkAddress(url, { allowLocal = false } = {}) {
  if (allowLocal || !url) return;
  const host = hostOf(url);
  if (!host) return;
  if (net.isIP(host)) {
    if (isLocalIp(host)) throw new LocalAddressError(host);
    return;
  }
  if (isLocalName(host)) throw new LocalAddressError(host);
  let addresses = [];
  try { addresses = await dns.promises.lookup(host, { all: true, verbatim: true }); } catch (e) { return; }
  if (addresses.some(a => isLocalIp(a.address))) throw new LocalAddressError(host);
}

/**
 * A dns.lookup for the connection itself that refuses an address on the local network.
 * `resolve` is dns.lookup; the tests give their own.
 */
function checkedLookup(resolve = dns.lookup) {
  return (hostname, options, callback) => {
    if (typeof options === 'function') { callback = options; options = {}; }
    const wantAll = options && options.all;
    resolve(hostname, { ...(typeof options === 'object' ? options : { family: options }), all: true }, (err, addresses) => {
      if (err) return callback(err);
      if (!addresses || !addresses.length || addresses.some(a => isLocalIp(a.address))) return callback(new LocalAddressError(hostname));
      if (wantAll) return callback(null, addresses);
      return callback(null, addresses[0].address, addresses[0].family);
    });
  };
}
const publicLookup = checkedLookup();

/**
 * fetch() for an address someone typed. With `allowLocal` (the Owner) it is the plain
 * fetch. Otherwise the request is made only to a public address, checked on the
 * address the connection uses, and redirects are not followed. Takes a body as text,
 * a Buffer, JSON already turned into text, or FormData; gives back a Response.
 */
async function guardedFetch(url, init = {}, { allowLocal = false, _lookup = null } = {}) {
  if (allowLocal) return fetch(url, init);
  const u = new URL(url);
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('Only http and https addresses can be used');
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (net.isIP(host) ? isLocalIp(host) : isLocalName(host)) throw new LocalAddressError(host);
  // Turn any body (FormData too) into bytes and its content type, the way fetch would send it.
  let body = null;
  const headers = new Headers(init.headers || {});
  if (init.body !== undefined && init.body !== null) {
    const req = new Request(u.href, { method: init.method || 'POST', body: init.body, headers });
    body = Buffer.from(await req.arrayBuffer());
    if (!headers.has('content-type') && req.headers.get('content-type')) headers.set('content-type', req.headers.get('content-type'));
    headers.set('content-length', String(body.length));
  }
  const lib = u.protocol === 'https:' ? https : http;
  return new Promise((resolve, reject) => {
    const req = lib.request(u, {
      method: init.method || 'GET',
      headers: Object.fromEntries(headers.entries()),
      // _lookup is only for the tests, to reach a stand-in server by a made-up name.
      lookup: _lookup || publicLookup,
      // A new connection every time, so each request's address is checked.
      agent: false,
      servername: net.isIP(host) ? undefined : host
    }, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => {
        const status = res.statusCode >= 200 && res.statusCode <= 599 ? res.statusCode : 502;
        const out = new Headers();
        for (const [k, v] of Object.entries(res.headers)) if (v !== undefined) out.set(k, Array.isArray(v) ? v.join(', ') : String(v));
        resolve(new Response([204, 205, 304].includes(status) ? null : Buffer.concat(chunks), { status, headers: out }));
      });
      res.on('error', reject);
    });
    const signal = init.signal;
    const onAbort = () => req.destroy(Object.assign(new Error('The request was stopped'), { name: signal.reason && signal.reason.name === 'TimeoutError' ? 'TimeoutError' : 'AbortError' }));
    if (signal) {
      if (signal.aborted) return onAbort();
      signal.addEventListener('abort', onAbort, { once: true });
    }
    req.on('error', err => reject(err && err.code === 'ELOCALADDRESS' ? err : Object.assign(new TypeError('fetch failed'), { cause: err })));
    req.on('close', () => { if (signal) signal.removeEventListener('abort', onAbort); });
    if (body) req.write(body);
    req.end();
  });
}

/** Whether this account is the Owner, who may use addresses on the local network. */
function mayUseLocal(user) {
  return Boolean(user && user.role === 'owner');
}

module.exports = { isLocalIp, isLocalName, checkAddress, checkedLookup, guardedFetch, mayUseLocal, LocalAddressError };
