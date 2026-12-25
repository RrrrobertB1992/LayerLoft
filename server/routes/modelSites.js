// Add from link (#65): settings and the import of a model from a model site's link.
// The work is done in server/utils/modelSites.js.
const express = require('express');
const rateLimit = require('express-rate-limit');
const router = express.Router();

const { authenticate, requirePermission } = require('../middleware/auth');
const { can } = require('../utils/roles');
const modelSites = require('../utils/modelSites');
const logger = require('../utils/logger');

// Each import makes several calls to the site, and sites limit how many an app may make.
const importLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many models added from links in a short time. Try again in a few minutes.' },
  validate: { xForwardedForHeader: false }
});

function sendError(res, err, what) {
  if (err && err.expose && Number.isInteger(err.status)) return res.status(err.status).json({ error: err.message });
  // Only the message: never the request, which may hold the token.
  logger.error('ModelSites', `${what} failed: ${err && err.message}`);
  return res.status(500).json({ error: `${what} failed. See the server log.` });
}

// Whether Add from link shows in the New Model dialog: it is on, and this account has its own token.
router.get('/status', authenticate, (req, res) => {
  res.json(modelSites.status(req.user.id));
});

/** Settings > Model Sites is for an admin (the on/off switch) or someone who may save their own token. */
function settingsOrOwnKeys(req, res, next) {
  if (can(req.user, 'manageSettings') || can(req.user, 'addOwnKeys')) return next();
  res.status(403).json({ error: 'Forbidden' });
}

// The settings: whether Add from link is on (the site's), and whether this account has
// saved its own token (#67). The token is never sent back.
router.get('/settings', authenticate, settingsOrOwnKeys, (req, res) => {
  res.json(modelSites.settingsForAdmin(req.user.id));
});

router.post('/settings', authenticate, settingsOrOwnKeys, (req, res) => {
  try {
    const body = req.body || {};
    if (modelSites.changesToken(body) && !can(req.user, 'addOwnKeys')) return res.status(403).json({ error: 'Your role can\'t save a token of its own' });
    res.json(modelSites.updateSettings(body, { userId: req.user.id, sitewide: can(req.user, 'manageSettings') }));
  } catch (err) {
    sendError(res, err, 'Saving the model site settings');
  }
});

// Adds the model at a pasted link, like an upload.
router.post('/import', authenticate, requirePermission('upload'), importLimiter, async (req, res) => {
  try {
    const { url, category_id } = req.body || {};
    const result = await modelSites.importFromLink({ link: url, userId: req.user.id, categoryId: category_id });
    if (result.status === 'duplicate') {
      return res.status(200).json({ duplicate: true, model_id: result.modelId, name: result.name, added: result.added, skipped: result.skipped, message: result.message });
    }
    logger.info('ModelSites', `User ${req.user.id} added "${result.name}" from Thingiverse (${result.files} file(s), ${result.pictures} picture(s)).`);
    res.status(201).json({ model_id: result.modelId, name: result.name, files: result.files, pictures: result.pictures, skipped: result.skipped });
  } catch (err) {
    sendError(res, err, 'Adding the model from the link');
  }
});

module.exports = router;
