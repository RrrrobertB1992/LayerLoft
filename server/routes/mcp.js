const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const { handleMcpMessage } = require('../mcp/handler');
const { getJwtSecret } = require('../middleware/auth');
const { get } = require('../database');
const logger = require('../utils/logger');

/**
 * Every MCP request needs an account (#103), and the tools then follow that account's
 * rules: private collections, and who may change a model.
 *
 * An MCP client sends a LayerLoft API key (Profile > API & Integrations) as
 * `Authorization: Bearer <key>`. A logged-in browser (the Test Connection button in
 * Settings) uses its login cookie, with the CSRF token on a POST, as the other pages do.
 * Viewers may use the read-only tools, so this doesn't refuse their POSTs the way
 * `authenticate` does; update_model refuses them itself.
 *
 * The account is read again from the database, so an API key of a deleted account
 * stops working, and a changed role counts at once.
 */
function mcpLogin(req, res, next) {
  const header = req.headers.authorization || '';
  const viaKey = header.startsWith('Bearer ');
  const token = viaKey ? header.slice(7).trim() : req.cookies.pv_token;
  const refuse = (status, message) => res.status(status).json({ error: message });
  if (!token) return refuse(401, 'Log in first: the MCP server needs a LayerLoft API key (Profile > API & Integrations), sent as "Authorization: Bearer <key>".');

  let decoded;
  try {
    decoded = jwt.verify(token, getJwtSecret());
  } catch (e) {
    return refuse(401, 'Invalid or expired API key');
  }
  if (!viaKey && req.method !== 'GET') {
    const csrf = req.headers['x-csrf-token'];
    if (!csrf || csrf !== decoded.csrfToken) return refuse(403, 'CSRF token missing or invalid');
  }
  const user = decoded && decoded.id != null ? get('SELECT id, username, role, token_version FROM users WHERE id = ?', [decoded.id]) : null;
  if (!user) return refuse(401, 'The account of this API key no longer exists');
  if ((decoded.tv || 0) !== (user.token_version || 0)) return refuse(401, 'This API key was made before the password changed. Make a new one in Profile > API & Integrations.');
  req.mcpUser = { id: user.id, username: user.username, role: user.role };
  next();
}

// In-memory active SSE clients
const sseClients = new Map();

/**
 * Clean up stale SSE connections periodically
 */
setInterval(() => {
  const now = Date.now();
  for (const [sessionId, client] of sseClients.entries()) {
    if (now - client.lastSeen > 120000) {
      try { client.res.end(); } catch (e) {}
      sseClients.delete(sessionId);
    }
  }
}, 60000);

// ─── SSE TRANSPORT (GET /api/mcp/sse) ──────────────────────────────────────────
router.get('/sse', mcpLogin, (req, res) => {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    'Connection': 'keep-alive',
    'Access-Control-Allow-Origin': '*'
  });

  const sessionId = crypto.randomBytes(16).toString('hex');
  sseClients.set(sessionId, { res, lastSeen: Date.now(), userId: req.mcpUser.id });

  logger.info(`[MCP] New SSE client connected: session=${sessionId}`);

  // Send initial endpoint event pointing to the message submission URL per MCP SSE spec
  res.write(`event: endpoint\ndata: /api/mcp/messages?sessionId=${sessionId}\n\n`);

  req.on('close', () => {
    logger.info(`[MCP] SSE client disconnected: session=${sessionId}`);
    sseClients.delete(sessionId);
  });
});

// ─── MESSAGE POST (POST /api/mcp/messages) ────────────────────────────────────
router.post('/messages', mcpLogin, express.json(), async (req, res) => {
  const sessionId = req.query.sessionId;
  const client = sessionId ? sseClients.get(sessionId) : null;
  // Answers go only to the stream of the account that opened it.
  if (client && client.userId !== req.mcpUser.id) {
    return res.status(403).json({ error: 'This MCP session belongs to another account' });
  }

  try {
    const response = await handleMcpMessage(req.body, req.mcpUser);

    if (client) {
      client.lastSeen = Date.now();
      client.res.write(`event: message\ndata: ${JSON.stringify(response)}\n\n`);
      return res.status(202).json({ accepted: true });
    }

    // If not connected via SSE, return direct JSON-RPC response
    res.json(response);
  } catch (err) {
    logger.error(`[MCP] Error processing message: ${err.message}`);
    res.status(500).json({ jsonrpc: '2.0', error: { code: -32603, message: err.message } });
  }
});

// ─── DIRECT STATELESS POST (/api/mcp) ─────────────────────────────────────────
router.post('/', mcpLogin, express.json(), async (req, res) => {
  try {
    const response = await handleMcpMessage(req.body, req.mcpUser);
    res.json(response);
  } catch (err) {
    logger.error(`[MCP] Direct POST error: ${err.message}`);
    res.status(500).json({ jsonrpc: '2.0', error: { code: -32603, message: err.message } });
  }
});

module.exports = router;

