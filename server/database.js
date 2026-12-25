const initSqlJs = require('sql.js');
const path = require('path');
const fs = require('fs');

const { DATA_DIR, DB_PATH, UPLOADS_DIR } = require('./config');
const { runMigrations } = require('./migrations');
const { normalizePrintersSetting } = require('./utils/printers');

// Ensure directories exist
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
if (!fs.existsSync(UPLOADS_DIR)) fs.mkdirSync(UPLOADS_DIR, { recursive: true });

let db = null;

// Save database to disk periodically and on changes
let saveTimeout = null;
let isSaving = false;

function saveDb(sync = false) {
  if (!db) return;
  
  if (sync) {
    try {
      const data = db.export();
      db.run('PRAGMA foreign_keys = ON');
      fs.writeFileSync(DB_PATH, Buffer.from(data));
      console.log('✓ Database written synchronously (shutdown).');
    } catch (err) {
      console.error('CRITICAL: Failed to write database during shutdown:', err);
    }
    return;
  }

  // Debounce regular saves
  if (saveTimeout) clearTimeout(saveTimeout);
  saveTimeout = setTimeout(() => {
    if (isSaving) {
      saveDb(); // Retry later if already saving
      return;
    }
    isSaving = true;
    try {
      const data = db.export();
      db.run('PRAGMA foreign_keys = ON');
      fs.writeFile(DB_PATH, Buffer.from(data), (err) => {
        isSaving = false;
        if (err) console.error('CRITICAL: Failed to write database asynchronously:', err);
      });
    } catch (err) {
      isSaving = false;
      console.error('CRITICAL: Failed to export database:', err);
    }
  }, 1000); // 1-second debounce
}

// Graceful shutdown hooks to prevent corruption
process.on('SIGINT', () => {
  saveDb(true);
  process.exit(0);
});
process.on('SIGTERM', () => {
  saveDb(true);
  process.exit(0);
});

// The 30-second auto-save. Started once, so opening the database again (a restore,
// a reset to stock) doesn't add another timer each time.
let autoSaveTimer = null;

/**
 * Opens the database. fresh: true starts from an empty database, as a new install
 * does, whatever is on disk, and leaves writing it to the caller (resetDatabase).
 */
async function initDatabase({ fresh = false } = {}) {
  const SQL = await initSqlJs();

  // Load existing database or create new one
  if (!fresh && fs.existsSync(DB_PATH)) {
    const fileBuffer = fs.readFileSync(DB_PATH);
    db = new SQL.Database(fileBuffer);
  } else {
    db = new SQL.Database();
  }

  // Enable foreign keys
  db.run('PRAGMA foreign_keys = ON');

  // ─── Base schema ─────────────────────────────────────────────────────
  // These CREATE TABLE statements are the fixed starting point for a new
  // database. Do not add columns here: add a migration in server/migrations.js.
  db.run(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE,
      email TEXT UNIQUE,
      password_hash TEXT NOT NULL,
      role TEXT DEFAULT 'user',
      preferred_slicer TEXT,
      password_reset_token TEXT,
      password_reset_expires DATETIME,
      oidc_sub TEXT,
      created_at DATETIME DEFAULT (datetime('now'))
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS system_settings (
      key TEXT PRIMARY KEY,
      value TEXT
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS user_invites (
      token TEXT PRIMARY KEY,
      email TEXT NOT NULL,
      expires_at DATETIME NOT NULL,
      created_at DATETIME DEFAULT (datetime('now'))
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS projects (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      description TEXT DEFAULT '',
      thumbnail TEXT,
      user_id INTEGER,
      created_at DATETIME DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS project_models (
      project_id INTEGER NOT NULL,
      model_id INTEGER NOT NULL,
      PRIMARY KEY (project_id, model_id),
      FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
      FOREIGN KEY (model_id) REFERENCES models(id) ON DELETE CASCADE
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS shares (
      id TEXT PRIMARY KEY, -- Unique slug/token
      model_id INTEGER NOT NULL,
      expires_at DATETIME,
      created_at DATETIME DEFAULT (datetime('now')),
      FOREIGN KEY (model_id) REFERENCES models(id) ON DELETE CASCADE
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS categories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      color TEXT DEFAULT '#8b5cf6',
      created_at DATETIME DEFAULT (datetime('now'))
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS tags (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      created_at DATETIME DEFAULT (datetime('now'))
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS materials (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      is_preset INTEGER DEFAULT 0,
      created_at DATETIME DEFAULT (datetime('now'))
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS models (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      description TEXT DEFAULT '',
      print_tips TEXT DEFAULT '',
      source_url TEXT DEFAULT '',
      category_id INTEGER,
      thumbnail TEXT,
      library_path TEXT UNIQUE, -- Path to the model directory
      custom_meta TEXT DEFAULT '{}',
      user_id INTEGER,
      created_at DATETIME DEFAULT (datetime('now')),
      updated_at DATETIME DEFAULT (datetime('now')),
      FOREIGN KEY (category_id) REFERENCES categories(id) ON DELETE SET NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS model_tags (
      model_id INTEGER NOT NULL,
      tag_id INTEGER NOT NULL,
      PRIMARY KEY (model_id, tag_id),
      FOREIGN KEY (model_id) REFERENCES models(id) ON DELETE CASCADE,
      FOREIGN KEY (tag_id) REFERENCES tags(id) ON DELETE CASCADE
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS files (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      model_id INTEGER NOT NULL,
      filename TEXT NOT NULL,
      original_name TEXT NOT NULL,
      file_type TEXT NOT NULL,
      file_size INTEGER DEFAULT 0,
      metadata TEXT,
      library_path TEXT UNIQUE, -- Path to the original file
      user_id INTEGER,
      thumbnail TEXT,
      uploaded_at DATETIME DEFAULT (datetime('now')),
      FOREIGN KEY (model_id) REFERENCES models(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS print_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      model_id INTEGER NOT NULL,
      printed_at DATETIME DEFAULT (datetime('now')),
      material_id INTEGER,
      user_id INTEGER,
      successful INTEGER DEFAULT 1,
      notes TEXT DEFAULT '',
      FOREIGN KEY (model_id) REFERENCES models(id) ON DELETE CASCADE,
      FOREIGN KEY (material_id) REFERENCES materials(id) ON DELETE SET NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
    )
  `);
  
  db.run(`
    CREATE TABLE IF NOT EXISTS system_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      level TEXT DEFAULT 'info',
      message TEXT NOT NULL,
      created_at DATETIME DEFAULT (datetime('now'))
    )
  `);

  // ─── Versioned migrations ─────────────────────────────────────────────
  // Every schema change after the CREATE TABLE statements above lives in
  // server/migrations.js as a numbered migration, recorded in schema_migrations.
  const dbFileExisted = !fresh && fs.existsSync(DB_PATH);
  try {
    const result = runMigrations(db, {
      log: (msg) => console.log(`[Database] ${msg}`),
      beforeApply: (pending, fromVersion) => {
        // Keep a copy of the database file as it was before this upgrade.
        if (!dbFileExisted) return;
        const toVersion = pending[pending.length - 1].version;
        const backupPath = `${DB_PATH}.before-migration-v${fromVersion}-to-v${toVersion}.bak`;
        if (!fs.existsSync(backupPath)) {
          fs.copyFileSync(DB_PATH, backupPath);
          console.log(`[Database] Saved a copy of the database before upgrading: ${backupPath}`);
        }
      }
    });
    if (result.applied.length && !fresh) {
      // Write the upgraded database straight away instead of waiting for the debounced save
      fs.writeFileSync(DB_PATH, Buffer.from(db.export()));
      db.run('PRAGMA foreign_keys = ON');
      console.log(`[Database] Schema upgraded from version ${result.from} to ${result.to}`);
    }
  } catch (e) {
    // Never keep running on a half-upgraded database. The file on disk is unchanged.
    console.error('[Database] CRITICAL: database upgrade failed, LayerLoft will not start:', e.message);
    db = null;
    throw e;
  }

  // ─── Startup maintenance (runs on every start, not a schema change) ─────
  try {
    // The first account is the Owner, with no limits, and is the only one. Before this
    // the first account (ID 1) was the "master admin", an admin with a few extra rights;
    // this turns it into the Owner on the first start. An Owner role found on any other
    // account (from a database changed by hand) goes back to Admin.
    db.run("UPDATE users SET role = 'admin' WHERE role = 'owner' AND id != (SELECT MIN(id) FROM users)");
    db.run("UPDATE users SET role = 'owner' WHERE id = (SELECT MIN(id) FROM users) AND role != 'owner'");

    // Self-heal any orphaned rows created when sql.js db.export() reset PRAGMA foreign_keys (#74)
    db.run('DELETE FROM files WHERE model_id NOT IN (SELECT id FROM models)');
    db.run('DELETE FROM model_tags WHERE model_id NOT IN (SELECT id FROM models) OR tag_id NOT IN (SELECT id FROM tags)');
    db.run('DELETE FROM project_models WHERE model_id NOT IN (SELECT id FROM models) OR project_id NOT IN (SELECT id FROM projects)');
    db.run('DELETE FROM print_history WHERE model_id NOT IN (SELECT id FROM models)');
    db.run('DELETE FROM shares WHERE model_id NOT IN (SELECT id FROM models)');
    db.run('DELETE FROM user_settings WHERE user_id NOT IN (SELECT id FROM users)');

    // Printers saved by 4.4.2 had two sidebar temperature checkboxes; turn them into
    // the one choice (hidden wins if both were ticked). Also after a backup is restored.
    // Each account keeps its own printers (#67).
    for (const printersRow of all("SELECT user_id, value FROM user_settings WHERE key = 'printers'")) {
      const printersText = normalizePrintersSetting(printersRow.value);
      if (printersText !== null) {
        db.run("UPDATE user_settings SET value = ? WHERE user_id = ? AND key = 'printers'", [printersText, printersRow.user_id]);
        console.log('[Database] Moved the printers\' sidebar temperature checkboxes to the one choice');
      }
    }
  } catch (e) { console.error('Startup maintenance failed:', e); }

  // ─── Seed Data (One-time only on initial setup) ───────────────────────
  const seeded = get("SELECT value FROM system_settings WHERE key = 'seeded_defaults'");
  if (!seeded) {
    const existingMats = all("SELECT id FROM materials");

    // Only materials are seeded. GyroidVault also seeded six categories (Functional,
    // Decorative, Mechanical, Figurines, Tools, Other); LayerLoft's categories come
    // from the sorting rules instead, so a new library starts without them.
    // Migration 4 removes the ones that are still empty from older databases.
    if (existingMats.length === 0) {
      const seedMaterials = [
        { name: 'PLA', is_preset: 1 },
        { name: 'PETG', is_preset: 1 },
        { name: 'ABS', is_preset: 1 },
        { name: 'ASA', is_preset: 1 },
        { name: 'TPU', is_preset: 1 },
      ];

      for (const m of seedMaterials) {
        db.run('INSERT OR IGNORE INTO materials (name, is_preset) VALUES (?, ?)', [m.name, m.is_preset]);
      }
    }
    db.run("INSERT OR REPLACE INTO system_settings (key, value) VALUES ('seeded_defaults', 'true')");
    db.run("INSERT OR IGNORE INTO system_settings (key, value) VALUES ('scan_grouping_mode', 'folder')");
  }

  if (!fresh) saveDb();
  console.log('✓ Database initialized');

  // Auto-save every 30 seconds
  if (!autoSaveTimer) autoSaveTimer = setInterval(saveDb, 30000);

  return db;
}

/**
 * Reset to stock: replaces the database with a new, empty one, as a new install
 * makes, holding only the user row given (the Owner). The new file is
 * written through a temporary file, so the database on disk is either the old one
 * or the new one, never half of each. If anything fails, the old database stays open
 * and on disk as it was. Returns nothing; throws on failure.
 */
async function resetDatabase(keepUser) {
  if (!keepUser || keepUser.id == null) throw new Error('No user to keep');
  const oldDb = db;
  // A save waiting to run would write the old database over the new one.
  if (saveTimeout) { clearTimeout(saveTimeout); saveTimeout = null; }
  try {
    await initDatabase({ fresh: true });
    const columns = all('PRAGMA table_info(users)').map(c => c.name);
    const keep = columns.filter(c => Object.prototype.hasOwnProperty.call(keepUser, c));
    db.run(
      `INSERT INTO users (${keep.map(c => `"${c}"`).join(', ')}) VALUES (${keep.map(() => '?').join(', ')})`,
      keep.map(c => (keepUser[c] === undefined ? null : keepUser[c]))
    );
    const data = Buffer.from(db.export());
    db.run('PRAGMA foreign_keys = ON');
    const tmp = path.join(path.dirname(DB_PATH), `.${path.basename(DB_PATH)}.reset.${process.pid}.tmp`);
    fs.writeFileSync(tmp, data);
    fs.renameSync(tmp, DB_PATH);
  } catch (e) {
    try { if (db && db !== oldDb) db.close(); } catch (_) { /* already gone */ }
    db = oldDb;
    throw e;
  }
  try { if (oldDb && oldDb !== db) oldDb.close(); } catch (_) { /* already closed */ }
}

// ─── Helper functions to wrap sql.js API ─────────────────────────────────

function getDb() {
  if (!db) throw new Error('Database not initialized');
  return db;
}

function all(sql, params = []) {
  const stmt = db.prepare(sql);
  if (params.length) stmt.bind(params);
  const results = [];
  while (stmt.step()) {
    results.push(stmt.getAsObject());
  }
  stmt.free();
  return results;
}

function get(sql, params = []) {
  const results = all(sql, params);
  return results[0] || null;
}

function run(sql, params = [], skipSave = false) {
  db.run(sql, params);
  const lastIdResult = all('SELECT last_insert_rowid() as id');
  const lastId = lastIdResult[0]?.id || 0;
  const changes = db.getRowsModified();
  if (!skipSave) {
    saveDb();
  }
  return { lastId, changes };
}

module.exports = { initDatabase, resetDatabase, getDb, all, get, run, saveDb, UPLOADS_DIR, DATA_DIR };
