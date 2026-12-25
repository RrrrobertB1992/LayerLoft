// AI tag and description suggestions (issues #60 and the description request). Mounted at /api/ai.
//
// The AI is only called when someone presses "Suggest tags" (or, with "Suggest
// tags for new uploads" on, when a new model has its picture), and only when an
// admin has turned a provider on. Suggestions are kept for the model's page; a tag
// or category is only given to the model when someone accepts it here.
const { can } = require('../utils/roles');
const express = require('express');
const multer = require('multer');
const router = express.Router();

const { get, run } = require('../database');
const { authenticate, requirePermission, canEditModel } = require('../middleware/auth');

const aiSuggestions = require('../utils/aiSuggestions');
const { aiLimiter } = require('../middleware/rateLimit');
const logger = require('../utils/logger');

/** Settings > AI is for an admin (the site's part) or someone who may set up their own providers. */
function settingsOrOwnKeys(req, res, next) {
  if (can(req.user, 'manageSettings') || can(req.user, 'addOwnKeys')) return next();
  res.status(403).json({ error: 'Forbidden' });
}

/** Refuses a patch with parts this account may not change: the site's, or its own providers. */
function refusedPart(user, patch) {
  const parts = aiSuggestions.patchParts(patch);
  if (parts.sitewide && !can(user, 'manageSettings')) return 'Only an admin can change the questions, the limit and suggestions for new uploads';
  if (parts.personal && !can(user, 'addOwnKeys')) return 'Your role can\'t set up AI providers of its own';
  return null;
}

/** Loads the model of :id and checks that the user may change it. */
function editableModel(req, res) {
  const model = get('SELECT * FROM models WHERE id = ?', [Number(req.params.id)]);
  if (!model) { res.status(404).json({ error: 'Model not found' }); return null; }
  if (!canEditModel(req.user, model)) { res.status(403).json({ error: 'Forbidden' }); return null; }
  return model;
}

function cleanName(value, max) {
  const text = String(value == null ? '' : value).replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
  return text && text.length <= max ? text : '';
}

// ─── Whether suggestions are turned on ──────────────────────────────────────
// For the Suggest tags buttons. Says nothing about keys or providers.
router.get('/status', authenticate, (req, res) => {
  try {
    // The account's own providers (#67).
    const s = aiSuggestions.readSettings(req.user.id);
    res.json({ available: aiSuggestions.isAvailable(s), suggest_new_uploads: s.suggestNewUploads, providers: aiSuggestions.readyProviders(s) });
  } catch (e) {
    res.status(500).json({ error: 'Failed to read the AI settings' });
  }
});

// ─── Settings (API keys are never sent back) ────────────────────────────────
// Settings > AI (issue #61) shows saved keys only as key_hint. The providers in it are
// the account's own (#67); the questions, the limit and the new-upload switch are the site's.
router.get('/settings', authenticate, settingsOrOwnKeys, (req, res) => {
  try {
    res.json(aiSuggestions.publicSettings(aiSuggestions.readSettings(req.user.id)));
  } catch (e) {
    res.status(500).json({ error: 'Failed to read the AI settings' });
  }
});

router.put('/settings', authenticate, settingsOrOwnKeys, async (req, res) => {
  try {
    const refused = refusedPart(req.user, req.body || {});
    if (refused) return res.status(403).json({ error: refused });
    // Only the Owner may point Ollama at an address on the local network (#67).
    const ollama = ((req.body || {}).providers || {}).ollama;
    if (ollama && typeof ollama === 'object' && ollama.url) {
      const netGuard = require('../utils/netGuard');
      try { await netGuard.checkAddress(String(ollama.url).trim(), { allowLocal: netGuard.mayUseLocal(req.user) }); } catch (e) { return res.status(400).json({ error: `Ollama: ${e.message}` }); }
    }
    res.json(aiSuggestions.saveSettings(req.body || {}, req.user.id));
  } catch (e) {
    if (e.status === 400) return res.status(400).json({ error: e.message });
    logger.error('AI', `Could not save the AI settings: ${e.message}`);
    res.status(500).json({ error: 'Failed to save the AI settings' });
  }
});

// Tries the AI with the settings in the admin's form, without saving them.
// { only: <id> } tries one provider; otherwise those turned on, in order.
router.post('/test', authenticate, settingsOrOwnKeys, async (req, res) => {
  try {
    const body = req.body || {};
    const r = await aiSuggestions.testSettings({ order: body.order, providers: body.providers, prompts: body.prompts }, { only: body.only || null, mode: body.mode === 'text' ? 'text' : 'picture', userId: req.user.id });
    logger.info('AI', `Settings test${body.only ? ` of ${body.only}` : ''}: ${r.ok ? `${r.label} answered` : 'no provider answered'}`);
    res.json(r);
  } catch (e) {
    if (e.status === 400) return res.status(400).json({ error: e.message });
    logger.error('AI', `The AI test failed: ${require('../utils/ai').redact(e.message, aiSuggestions.savedKeys())}`);
    res.status(500).json({ error: 'The AI test failed' });
  }
});

// Asks a provider which models it offers (and, for an online one, which the API key may
// use), for the Model box. { provider, url?, api_key? }; a key left out is the saved one.
router.post('/provider-models', authenticate, settingsOrOwnKeys, async (req, res) => {
  try {
    const body = req.body || {};
    res.json(await aiSuggestions.modelsFor({ provider: body.provider, url: body.url, api_key: body.api_key }, { userId: req.user.id }));
  } catch (e) {
    if (e.status === 400) return res.status(400).json({ error: e.message });
    logger.error('AI', `Could not list models: ${require('../utils/ai').redact(e.message, aiSuggestions.savedKeys())}`);
    res.status(500).json({ error: 'Could not list the models' });
  }
});

// The question as it would be asked, with the texts in the admin's form.
router.post('/prompt-preview', authenticate, requirePermission('manageSettings'), (req, res) => {
  try {
    res.json({ prompt: aiSuggestions.previewPrompt((req.body || {}).prompts) });
  } catch (e) {
    if (e.status === 400) return res.status(400).json({ error: e.message });
    logger.error('AI', `Could not make the prompt preview: ${e.message}`);
    res.status(500).json({ error: 'Failed to show the question' });
  }
});

// ─── A model that is not made yet (the New Model dialog) ────────────────────
// Takes the small picture the browser made of the files, the name and description typed so
// far and the file names. Nothing is stored and the files themselves never come here.
const draftUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 3 * 1024 * 1024, files: 1, fields: 10 } });
router.post('/suggest-draft', authenticate, requirePermission('upload'), aiLimiter, (req, res, next) => {
  draftUpload.single('image')(req, res, err => {
    if (!err) return next();
    res.status(err.code === 'LIMIT_FILE_SIZE' ? 413 : 400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? 'The picture is too big (3 MB at most)' : 'The picture could not be read' });
  });
}, async (req, res) => {
  try {
    const body = req.body || {};
    let fileNames = [];
    try { fileNames = JSON.parse(body.file_names || '[]'); } catch (e) { fileNames = []; }
    if (!Array.isArray(fileNames)) fileNames = [];
    const name = String(body.name || '').slice(0, 200);
    const description = String(body.description || '').slice(0, 5000);
    if (!req.file && !name.trim() && !fileNames.length) return res.status(400).json({ error: 'Add a file or type a name first, so the AI has something to look at' });
    res.json(await aiSuggestions.suggestDraft({ name, description, fileNames: fileNames.map(String), picture: req.file || null, provider: String(body.provider || '') || null, userId: req.user.id }));
  } catch (e) {
    if (e.status && e.status < 600) return res.status(e.status).json({ error: e.message, failures: e.failures || [] });
    logger.error('AI', `Suggestions for a new model failed: ${require('../utils/ai').redact(e.message, aiSuggestions.savedKeys())}`);
    res.status(500).json({ error: 'Failed to get suggestions' });
  }
});

// ─── A model's suggestions ──────────────────────────────────────────────────
router.get('/models/:id/suggestions', authenticate, (req, res) => {
  try {
    const model = editableModel(req, res);
    if (!model) return;
    res.json(aiSuggestions.suggestionView(model.id, aiSuggestions.readSettings(req.user.id)));
  } catch (e) {
    res.status(500).json({ error: 'Failed to read the suggestions' });
  }
});

// Asks the AI now and waits for its answer.
router.post('/models/:id/suggestions', authenticate, aiLimiter, async (req, res) => {
  try {
    const model = editableModel(req, res);
    if (!model) return;
    res.json(await aiSuggestions.suggestForModel(model.id, { provider: (req.body || {}).provider || null, userId: req.user.id }));
  } catch (e) {
    if (e.status && e.status < 600) return res.status(e.status).json({ error: e.message, failures: e.failures || [] });
    logger.error('AI', `Tag suggestions failed: ${require('../utils/ai').redact(e.message, aiSuggestions.savedKeys())}`);
    res.status(500).json({ error: 'Failed to get tag suggestions' });
  }
});

// Gives the model one suggested tag or the suggested category.
router.post('/models/:id/suggestions/accept', authenticate, (req, res) => {
  try {
    const model = editableModel(req, res);
    if (!model) return;
    const body = req.body || {};
    if (body.tag !== undefined) {
      const name = cleanName(body.tag, 60);
      if (!name) return res.status(400).json({ error: 'A tag name is required' });
      let tag = get('SELECT id, name FROM tags WHERE lower(name) = lower(?)', [name]);
      if (!tag) {
        run('INSERT INTO tags (name) VALUES (?)', [name]);
        tag = get('SELECT id, name FROM tags WHERE name = ?', [name]);
      }
      run('INSERT OR IGNORE INTO model_tags (model_id, tag_id) VALUES (?, ?)', [model.id, tag.id]);
      aiSuggestions.dropFromSuggestions(model.id, { tag: name });
    } else if (body.category !== undefined) {
      const name = cleanName(body.category, 80);
      if (!name) return res.status(400).json({ error: 'A category name is required' });
      let cat = get('SELECT id, name FROM categories WHERE lower(name) = lower(?)', [name]);
      if (!cat) {
        // Only an account that may manage categories adds one, as in Settings.
        if (!can(req.user, 'manageTaxonomy')) return res.status(403).json({ error: `Your role can't add categories, so the new category "${name}" wasn't added.` });
        run('INSERT INTO categories (name) VALUES (?)', [name]);
        cat = get('SELECT id, name FROM categories WHERE name = ?', [name]);
      }
      run('UPDATE models SET category_id = ? WHERE id = ?', [cat.id, model.id]);
      aiSuggestions.dropFromSuggestions(model.id, { category: name });
    } else if (body.description !== undefined) {
      // The suggested description, as stored: only into an empty description.
      const row = get('SELECT description FROM ai_suggestions WHERE model_id = ?', [model.id]);
      if (!row || !row.description) return res.status(404).json({ error: 'There is no suggested description for this model' });
      if (String(model.description || '').trim()) return res.status(409).json({ error: 'This model already has a description, so the suggestion was not used.' });
      run('UPDATE models SET description = ? WHERE id = ?', [row.description, model.id]);
      aiSuggestions.dropFromSuggestions(model.id, { description: true });
    } else {
      return res.status(400).json({ error: 'Send a tag, a category or the description to accept' });
    }
    run("UPDATE models SET updated_at = datetime('now') WHERE id = ?", [model.id]);
    // A model in the store keeps its tags and category in meta.json too.
    if (model.content_hash) require('../utils/store').syncMetaFromDb(model.id);
    res.json(aiSuggestions.suggestionView(model.id, aiSuggestions.readSettings(req.user.id)));
  } catch (e) {
    logger.error('AI', `Could not accept a suggestion: ${e.message}`);
    res.status(500).json({ error: 'Failed to accept the suggestion' });
  }
});

// Leaves out one suggested tag or the suggested category. Nothing changes on the model.
router.post('/models/:id/suggestions/ignore', authenticate, (req, res) => {
  try {
    const model = editableModel(req, res);
    if (!model) return;
    const body = req.body || {};
    if (body.tag === undefined && body.category === undefined && body.description === undefined) return res.status(400).json({ error: 'Send a tag, a category or the description to ignore' });
    aiSuggestions.dropFromSuggestions(model.id, { tag: body.tag, category: body.category, description: body.description !== undefined });
    res.json(aiSuggestions.suggestionView(model.id, aiSuggestions.readSettings(req.user.id)));
  } catch (e) {
    res.status(500).json({ error: 'Failed to ignore the suggestion' });
  }
});

// Ignores every suggestion of the model.
router.delete('/models/:id/suggestions', authenticate, (req, res) => {
  try {
    const model = editableModel(req, res);
    if (!model) return;
    aiSuggestions.clearSuggestions(model.id);
    res.json(aiSuggestions.suggestionView(model.id, aiSuggestions.readSettings(req.user.id)));
  } catch (e) {
    res.status(500).json({ error: 'Failed to clear the suggestions' });
  }
});

module.exports = router;
