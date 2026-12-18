// Add from link (#65): settings and the import of a model from a model site's link.
// The work is done in server/utils/modelSites.js.
const express = require('express');
const rateLimit = require('express-rate-limit');
const router = express.Router();

const { authenticate, requirePermission } = require('../middleware/auth');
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

// Whether Add from link shows in the New Model dialog.
router.get('/status', authenticate, (req, res) => {
  res.json(modelSites.status());
});

// The admin's settings. The token is never sent back, only whether one is saved.
router.get('/settings', authenticate, requirePermission('manageSettings'), (req, res) => {
  res.json(modelSites.settingsForAdmin());
});

router.post('/settings', authenticate, requirePermission('manageSettings'), (req, res) => {
  try {
    res.json(modelSites.updateSettings(req.body || {}));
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
