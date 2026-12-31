require('dotenv').config();
const express = require('express');
const path = require('path');
const fs = require('fs');
const helmet = require('helmet');
const cors = require('cors');
const cookieParser = require('cookie-parser');
const multer = require('multer');

// Centralized configuration and logging
const { PORT, UPLOADS_DIR, LIBRARY_PATH, STORE_PATH } = require('./config');
const logger = require('./utils/logger');

// Global unhandled error logging for Docker / Unraid visibility
process.on('uncaughtException', (err) => {
  logger.error('CRASH', 'Uncaught Exception:', err);
});
process.on('unhandledRejection', (reason, promise) => {
  logger.error('CRASH', 'Unhandled Promise Rejection at:', promise, 'reason:', reason);
});

// Database & Middleware
const { initDatabase, get, saveDb } = require('./database');
const serverLock = require('./utils/serverLock');
const { setUploadsDir } = require('./middleware/upload');
const { userFromToken } = require('./middleware/auth');
const { apiLimiter } = require('./middleware/rateLimit');
const { guardFiles, cacheModelFile, CACHE_STORE_SECONDS } = require('./middleware/fileAccess');
const { getSettingBool } = require('./utils/modelHelpers');

// Background Services
const { startBackgroundServices, stopBackgroundServices } = require('./services/backgroundTasks');

// Modular Routers
const authRoutes = require('./routes/auth');
const modelsRoutes = require('./routes/models');
const { router: filesRoutes, uploadSlicerHandler } = require('./routes/files');
const projectsRoutes = require('./routes/projects');
const browseRoutes = require('./routes/browse');
const modelSitesRoutes = require('./routes/modelSites');
const taxonomyRoutes = require('./routes/taxonomy');
const settingsRoutes = require('./routes/settings');
const mcpRoutes = require('./routes/mcp');
const storeRoutes = require('./routes/store');
const aiRoutes = require('./routes/ai');

const app = express();

// Behind a reverse proxy every request seems to come from the proxy, so the login lock
// (and Settings > Security > Blocked IP Addresses) would count everyone as one address.
// TRUST_PROXY says how many proxies are in front of LayerLoft (1 for one), or names the
// ones to trust (loopback, uniquelocal, or addresses). Unset, the proxy is not trusted.
function trustProxySetting(raw) {
  const value = String(raw === undefined ? '' : raw).trim();
  if (!value || /^(false|no|off|0)$/i.test(value)) return false;
  if (/^(true|yes|on)$/i.test(value)) return true;
  if (/^\d+$/.test(value)) return Number(value);
  return value;
}
const TRUST_PROXY = trustProxySetting(process.env.TRUST_PROXY);
if (TRUST_PROXY !== false) app.set('trust proxy', TRUST_PROXY);

// The websocket origins of the saved printers (ws://host:port or wss://...),
// for the Content-Security-Policy. Only plain origins are passed on.
// Every account's printers are listed (#67): the rules are made before the login is read.
function printerSocketSources() {
  try {
    const printers = require('./utils/userSettings').everyonesPrinters();
    const origins = new Set();
    for (const p of printers) {
      if (!p || typeof p.url !== 'string' || !p.url) continue;
      let u;
      try { u = new URL(p.url); } catch (e) { continue; }
      if (u.protocol !== 'http:' && u.protocol !== 'https:') continue;
      const origin = `${u.protocol === 'https:' ? 'wss:' : 'ws:'}//${u.host}`;
      if (/^wss?:\/\/[A-Za-z0-9.\-:[\]]+$/.test(origin)) origins.add(origin);
    }
    return [...origins].join(' ');
  } catch (e) {
    return '';
  }
}

// ─── Security & Parsing Middleware ─────────────────────────────────────────

app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", "'unsafe-inline'"],
      scriptSrcAttr: ["'unsafe-inline'"],
      styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com", "https:"],
      styleSrcAttr: ["'unsafe-inline'"],
      fontSrc: ["'self'", "https:", "data:", "blob:", "chrome-extension:", "moz-extension:"],
      imgSrc: ["'self'", "data:", "blob:", "https:"],
      // The sidebar printer widget talks to each printer's Moonraker websocket
      // straight from the browser, so the saved printers' addresses are allowed.
      connectSrc: ["'self'", "https://api.github.com", "blob:", "data:", () => printerSocketSources()],
      workerSrc: ["'self'", "blob:"],
      objectSrc: ["'none'"],
      baseUri: ["'self'"],
      upgradeInsecureRequests: null
    }
  },
  crossOriginEmbedderPolicy: false,
  crossOriginOpenerPolicy: false,
  crossOriginResourcePolicy: false,
  hsts: false // Intentionally disabled for local Docker/HTTP deployments
}));

app.use(cors());
app.use(cookieParser());
app.use(express.json());
app.use(logger.requestLogger);

// ─── Private Instance Gatekeeper ───────────────────────────────────────────

const tokenOf = req => {
  if (req.cookies.pv_token) return req.cookies.pv_token;
  const auth = req.headers.authorization;
  return auth && auth.startsWith('Bearer ') ? auth.split(' ')[1] : null;
};

app.use((req, res, next) => {
  // A share link's files: no login is asked for (guardFiles checks that the link opens
  // that file), but a login that is there still counts, as for any other file.
  if (req.query && req.query.share && (req.path.startsWith('/api/files/') || /^\/api\/models\/\d+\/download$/.test(req.path) || /^\/(store-files|uploads|library-files)\//.test(req.path))) {
    const token = tokenOf(req);
    if (token) {
      try {
        const user = userFromToken(token);
        if (user) req.user = user;
      } catch (e) { /* invalid or expired: counts as no login */ }
    }
    return next();
  }
  // Always permit public auth, health check, public config, release notes, static assets, and public shares
  if (
    req.path === '/healthz' ||
    req.path.startsWith('/api/auth/') ||
    req.path === '/api/system/public-config' ||
    req.path.startsWith('/api/shares/') ||
    req.path === '/api/system/updates' ||
    req.path === '/api/system/release-notes' ||
    req.path.startsWith('/js/') ||
    req.path.startsWith('/css/') ||
    req.path.startsWith('/img/') ||
    // The new front end's page and files (issue #67); it asks for a login itself.
    req.path === '/next' ||
    req.path.startsWith('/next/') ||
    req.path.startsWith('/favicon') ||
    req.path.startsWith('/icon') ||
    req.path === '/' ||
    req.path.startsWith('/index.html')
  ) {
    return next();
  }

  // Populate req.user whenever a valid token is present; enforce if private instance is enabled
  const token = tokenOf(req);
  if (token) {
    // The account as it is now (#118): a deleted account's token counts as no login.
    let user = null;
    try {
      user = userFromToken(token);
    } catch (e) { /* invalid or expired */ }
    if (user) req.user = user;
    else if (getSettingBool('require_login_to_view')) {
      return res.status(401).json({ error: 'Private instance - invalid token' });
    }
  } else if (getSettingBool('require_login_to_view')) {
    return res.status(401).json({ error: 'Private instance - login required' });
  }
  next();
});

// ─── Rate Limiting ─────────────────────────────────────────────────────────

app.use('/api', apiLimiter);

// ─── Health Check Endpoint (Docker / Unraid Container Reliability) ─────────

app.get('/healthz', (req, res) => {
  try {
    const dbCheck = get('SELECT 1 as alive');
    if (!dbCheck || dbCheck.alive !== 1) {
      return res.status(503).json({ status: 'unhealthy', database: 'error' });
    }
    const pkg = require('../package.json');
    res.json({
      status: 'ok',
      version: pkg.version,
      uptime: Math.floor(process.uptime()),
      timestamp: new Date().toISOString(),
      database: 'connected'
    });
  } catch (err) {
    res.status(503).json({ status: 'unhealthy', error: err.message });
  }
});

// ─── Static File Serving ───────────────────────────────────────────────────

app.use(express.static(path.join(__dirname, '..', 'public')));

// occt-import-js (OpenCASCADE STEP/STP importer) served directly from node_modules for worker isolation
app.use('/js/vendor/occt', express.static(path.join(__dirname, '..', 'node_modules', 'occt-import-js', 'dist'), {
  setHeaders: (res) => {
    res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self' 'unsafe-eval' 'wasm-unsafe-eval'; connect-src 'self'");
  }
}));

app.use('/uploads', guardFiles('uploads', UPLOADS_DIR), express.static(UPLOADS_DIR, { setHeaders: cacheModelFile() }));
// Models from the old library folder that are not in the store yet are read from
// there (read-only).
if (fs.existsSync(LIBRARY_PATH)) {
  app.use('/library-files', guardFiles('library', LIBRARY_PATH), express.static(LIBRARY_PATH, { setHeaders: cacheModelFile() }));
}
// Each of these three is checked first (server/middleware/fileAccess.js): a file is served
// only to an account that may open its model, or with that model's share link.
// Files of models in the hash store. Dotfiles (the .staging folder) are never served.
app.use('/store-files', guardFiles('store', STORE_PATH), express.static(STORE_PATH, { dotfiles: 'ignore', index: false, setHeaders: cacheModelFile(CACHE_STORE_SECONDS) }));

// Direct file access fallback for uploads (same check as above)
app.get('/uploads/:filename', guardFiles('uploads', UPLOADS_DIR), (req, res) => {
  const safeFilename = path.basename(req.params.filename);
  const filePath = path.join(UPLOADS_DIR, safeFilename);
  if (fs.existsSync(filePath)) {
    cacheModelFile()(res);
    res.sendFile(filePath);
  } else {
    res.status(404).json({ error: 'File not found' });
  }
});

// ─── Route Mounting ────────────────────────────────────────────────────────

app.use('/api/auth', authRoutes);
app.use('/api/models', modelsRoutes);
app.use('/api/files', filesRoutes);
app.post('/api/upload-slicer', uploadSlicerHandler); // Legacy / direct slicer upload hook
app.use('/api/projects', projectsRoutes);
app.use('/api/browse', browseRoutes);
app.use('/api/model-sites', modelSitesRoutes);
app.use('/api', taxonomyRoutes);
app.use('/api', settingsRoutes);
app.use('/api/mcp', mcpRoutes);
app.use('/api/store', storeRoutes);
app.use('/api/ai', aiRoutes);

// ─── SPA Fallback & Global Error Handler ───────────────────────────────────

app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, '..', 'public', 'index.html'));
});

app.use((err, req, res, next) => {
  // Errors meant for the person: a refused upload, a file over the size limit,
  // a request body that isn't valid JSON. Say what went wrong instead of a 500.
  if (err instanceof multer.MulterError) {
    const status = err.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
    return res.status(status).json({ error: err.code === 'LIMIT_FILE_SIZE' ? 'The file is larger than the 500 MB upload limit.' : err.message });
  }
  if (err && err.expose && Number.isInteger(err.status) && err.status >= 400 && err.status < 500) {
    return res.status(err.status).json({ error: err.message });
  }
  logger.error('Server', 'Unhandled route error:', err);
  res.status(500).json({ error: 'Internal server error' });
});

// ─── Bootstrap & Server Lifecycle ──────────────────────────────────────────

(async () => {
  try {
    await initDatabase();
    // Before 5.0 the Thingiverse token was the site's; it becomes the Owner's own (#67).
    try {
      if (require('./utils/modelSites').moveSavedTokenToOwner()) logger.info('ModelSites', 'The saved Thingiverse token is now the Owner\'s own');
    } catch (e) { logger.warn('ModelSites', `Could not move the saved Thingiverse token: ${e.message}`); }
  } catch (err) {
    logger.error('System', 'Could not open the database, shutting down:', err);
    process.exit(1);
  }
  setUploadsDir(UPLOADS_DIR);
  serverLock.claim();

  // Graceful shutdown handling
  const shutdown = () => {
    logger.info('System', 'Shutting down server, saving database...');
    stopBackgroundServices();
    saveDb(true);
    serverLock.release();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  process.on('SIGUSR2', shutdown); // Nodemon restart signal

  const server = app.listen(PORT, '0.0.0.0', () => {
    logger.info('System', `LayerLoft running on http://0.0.0.0:${PORT}`);
    logger.info('System', `Model store: ${STORE_PATH}`);
    if (TRUST_PROXY !== false) logger.info('System', `Trusting the reverse proxy in front of LayerLoft (TRUST_PROXY=${process.env.TRUST_PROXY}): addresses come from X-Forwarded-For.`);
    if (fs.existsSync(LIBRARY_PATH)) {
      logger.info('System', `Old library folder: ${LIBRARY_PATH}. Its models are only read, until "Copy into the store" copies them. LayerLoft never changes, moves or deletes files there.`);
    }
    if (process.env.USE_LIBRARY_FOLDER) {
      logger.warn('System', 'USE_LIBRARY_FOLDER is no longer used: LayerLoft does not scan or sync a library folder any more. You can remove it from .env.');
    }
    startBackgroundServices();
  });

  server.on('error', (err) => {
    if (err.code === 'EADDRINUSE') {
      logger.warn('System', `0.0.0.0:${PORT} in use, binding to 127.0.0.1:${PORT}...`);
      app.listen(PORT, '127.0.0.1', () => {
        logger.info('System', `LayerLoft running on http://localhost:${PORT}`);
        startBackgroundServices();
      });
    } else {
      logger.error('System', 'Server listen error:', err);
      throw err;
    }
  });
})();

