/**
 * LayerLoft database migrations.
 *
 * Every schema change is a numbered migration. The numbers that have been
 * applied are recorded in the `schema_migrations` table, so each migration runs
 * exactly once per database, in order, inside a transaction.
 *
 * Rules for adding a migration:
 *  - Append a new entry with the next number. Never renumber, edit or remove an
 *    entry that has been released, because databases out there already recorded it.
 *  - Never add columns to the CREATE TABLE statements in database.js. Those
 *    statements are the fixed starting point; new columns go in a migration.
 *  - Keep existing data. Do not drop or rewrite columns or tables.
 *
 * This module only needs a sql.js Database object, so the tests can run it on an
 * in-memory database without starting the server.
 */

/** Adds a column only when the table does not have it yet. Used by migration 1 only. */
function addColumnIfMissing(db, table, column, definition) {
  const cols = tableColumns(db, table);
  if (!cols.includes(column)) {
    db.run(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
    return true;
  }
  return false;
}

function tableColumns(db, table) {
  const res = db.exec(`PRAGMA table_info(${table})`);
  if (!res.length) return [];
  const nameIdx = res[0].columns.indexOf('name');
  return res[0].values.map(row => row[nameIdx]);
}

function tableExists(db, table) {
  const res = db.exec("SELECT name FROM sqlite_master WHERE type='table' AND name=?", [table]);
  return !!(res.length && res[0].values.length);
}

/** The categories GyroidVault seeded into a new database, with their colours. */
const GYROIDVAULT_DEFAULT_CATEGORIES = [
  ['Functional', '#00d4ff'],
  ['Decorative', '#8b5cf6'],
  ['Mechanical', '#f59e0b'],
  ['Figurines', '#ec4899'],
  ['Tools', '#10b981'],
  ['Other', '#64748b']
];

const MIGRATIONS = [
  {
    version: 1,
    name: 'baseline-2.5.0',
    // Databases made before versioned migrations existed can come from any
    // GyroidVault / LayerLoft release, so this one migration has to look at which
    // columns are already there. It brings every such database to the v2.5.0
    // schema. Every later migration is a plain, unconditional change.
    up(db) {
      addColumnIfMissing(db, 'models', 'user_id', 'INTEGER');
      addColumnIfMissing(db, 'files', 'user_id', 'INTEGER');
      addColumnIfMissing(db, 'files', 'thumbnail', 'TEXT');
      addColumnIfMissing(db, 'projects', 'visibility', "TEXT DEFAULT 'public'");
      addColumnIfMissing(db, 'print_history', 'user_id', 'INTEGER');

      addColumnIfMissing(db, 'users', 'email', 'TEXT');
      addColumnIfMissing(db, 'users', 'password_reset_token', 'TEXT');
      addColumnIfMissing(db, 'users', 'password_reset_expires', 'DATETIME');
      addColumnIfMissing(db, 'users', 'preferred_slicer', 'TEXT');
      addColumnIfMissing(db, 'users', 'oidc_sub', 'TEXT');
      db.run('CREATE INDEX IF NOT EXISTS idx_users_oidc_sub ON users(oidc_sub)');

      addColumnIfMissing(db, 'models', 'parent_id', 'INTEGER');
      addColumnIfMissing(db, 'models', 'source_url', 'TEXT');
      addColumnIfMissing(db, 'models', 'preview_file_id', 'INTEGER');

      addColumnIfMissing(db, 'files', 'metadata', 'TEXT');
      if (addColumnIfMissing(db, 'files', 'library_path', 'TEXT')) {
        db.run('CREATE UNIQUE INDEX IF NOT EXISTS idx_files_library_path ON files(library_path)');
      }
      addColumnIfMissing(db, 'files', 'is_archive_entry', 'INTEGER DEFAULT 0');
      addColumnIfMissing(db, 'files', 'archive_entry_path', 'TEXT');

      if (addColumnIfMissing(db, 'models', 'library_path', 'TEXT')) {
        db.run('CREATE UNIQUE INDEX IF NOT EXISTS idx_models_library_path ON models(library_path)');
      }
      addColumnIfMissing(db, 'models', 'custom_meta', 'TEXT DEFAULT "{}"');

      // Composite and foreign key indexes
      db.run('CREATE INDEX IF NOT EXISTS idx_files_model_id ON files(model_id)');
      db.run('CREATE INDEX IF NOT EXISTS idx_files_file_type ON files(file_type)');
      db.run('CREATE INDEX IF NOT EXISTS idx_model_tags_model_id ON model_tags(model_id)');
      db.run('CREATE INDEX IF NOT EXISTS idx_project_models_model_id ON project_models(model_id)');
      db.run('CREATE INDEX IF NOT EXISTS idx_project_models_project_id ON project_models(project_id)');
      db.run('CREATE INDEX IF NOT EXISTS idx_print_history_model_id ON print_history(model_id)');
      db.run('CREATE INDEX IF NOT EXISTS idx_models_category_id ON models(category_id)');
      db.run('CREATE INDEX IF NOT EXISTS idx_models_user_id ON models(user_id)');
      db.run('CREATE INDEX IF NOT EXISTS idx_models_parent_id ON models(parent_id)');
      db.run('CREATE INDEX IF NOT EXISTS idx_models_updated_at ON models(updated_at)');
      db.run('CREATE INDEX IF NOT EXISTS idx_models_created_at ON models(created_at)');
      db.run('CREATE INDEX IF NOT EXISTS idx_files_library_path ON files(library_path)');
      db.run('CREATE INDEX IF NOT EXISTS idx_files_file_size ON files(file_size)');
      db.run('CREATE INDEX IF NOT EXISTS idx_files_thumbnail ON files(thumbnail)');
      db.run('CREATE INDEX IF NOT EXISTS idx_models_name ON models(name)');
    }
  },
  {
    // Hash storage: a model imported into the store is identified by the
    // SHA-256 of its main file, and each stored file keeps its own hash.
    version: 2,
    name: 'content-hash',
    up(db) {
      db.run('ALTER TABLE models ADD COLUMN content_hash TEXT');
      db.run('CREATE UNIQUE INDEX IF NOT EXISTS idx_models_content_hash ON models(content_hash) WHERE content_hash IS NOT NULL');
      db.run('ALTER TABLE files ADD COLUMN content_hash TEXT');
      db.run('CREATE INDEX IF NOT EXISTS idx_files_content_hash ON files(content_hash)');
    }
  },
  {
    // Folder import: remembers which source files were already imported, so a
    // second scan of the same folder or drive skips them without reading them again,
    // and a model you deleted is not brought back by the next scan.
    version: 3,
    name: 'import-sources',
    up(db) {
      db.run(`
        CREATE TABLE import_sources (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          source_key TEXT NOT NULL UNIQUE,
          file_size INTEGER NOT NULL,
          file_mtime INTEGER NOT NULL,
          content_hash TEXT NOT NULL,
          imported_at DATETIME DEFAULT (datetime('now'))
        )
      `);
      db.run('CREATE INDEX idx_import_sources_hash ON import_sources(content_hash)');
    }
  },
  {
    // GyroidVault seeded six categories into every new database. LayerLoft's
    // categories come from the sorting rules, so those six only sat empty beside
    // them. This removes each one that still has GyroidVault's name and colour and
    // holds no models. A category with models, or one you recoloured, is kept.
    version: 4,
    name: 'remove-empty-default-categories',
    up(db) {
      for (const [name, color] of GYROIDVAULT_DEFAULT_CATEGORIES) {
        db.run(
          `DELETE FROM categories
           WHERE name = ? AND lower(color) = ?
             AND NOT EXISTS (SELECT 1 FROM models WHERE models.category_id = categories.id)`,
          [name, color]
        );
      }
    }
  },
  {
    // LayerLoft showed 3MF files lying down (it did not stand the Z-up file up) and
    // read OBJ files Z-up, when most are Y-up. The pictures the grid rendered of
    // those models were saved as their thumbnails, so this removes them from the
    // database and the grid renders those models again, standing up. Only a picture
    // LayerLoft rendered ("<time>-<hex>.png") of a model shown from a 3MF or OBJ file
    // goes; images from the model's files, and STL models, are kept. The old picture
    // is replaced (and deleted) the next time the grid saves one for the model.
    version: 5,
    name: 'rerender-3mf-obj-previews',
    up(db) {
      db.run(`
        UPDATE models SET thumbnail = NULL
        WHERE (thumbnail GLOB '[0-9]*-*.png' OR thumbnail GLOB 'thumbs/[0-9]*-*.png')
          AND NOT EXISTS (SELECT 1 FROM files f WHERE f.model_id = models.id AND f.filename = models.thumbnail)
          AND (
            (preview_file_id IS NOT NULL
              AND (SELECT file_type FROM files WHERE id = models.preview_file_id) IN ('3mf', 'obj'))
            OR (preview_file_id IS NULL
              AND NOT EXISTS (SELECT 1 FROM files WHERE model_id = models.id AND file_type = 'stl')
              AND EXISTS (SELECT 1 FROM files WHERE model_id = models.id AND file_type IN ('3mf', 'obj')))
          )
      `);
    }
  },
  {
    // Who designed a model and under which license it may be shared. Both are
    // typed in on the model page, kept in meta.json and searchable.
    version: 6,
    name: 'creator-license',
    up(db) {
      addColumnIfMissing(db, 'models', 'creator', 'TEXT');
      addColumnIfMissing(db, 'models', 'license', 'TEXT');
    }
  },
  {
    // Smart collections (#53): a collection that fills itself from saved rules. The
    // rules are JSON text; a normal collection keeps NULL here and its models as before.
    version: 7,
    name: 'smart-collections',
    up(db) {
      db.run('ALTER TABLE projects ADD COLUMN smart_rules TEXT');
    }
  },
  {
    // AI tag suggestions (#60): the tags and category an AI suggested for a model,
    // kept until they are accepted or ignored on the model's page. Nothing in here
    // is ever given to a model by itself. status: waiting (a new upload waiting for
    // its picture), ready, or failed (error says why).
    version: 8,
    name: 'ai-suggestions',
    up(db) {
      db.run(`
        CREATE TABLE ai_suggestions (
          model_id INTEGER PRIMARY KEY,
          status TEXT NOT NULL DEFAULT 'waiting',
          tags TEXT NOT NULL DEFAULT '[]',
          category TEXT,
          provider TEXT,
          error TEXT,
          created_at DATETIME DEFAULT (datetime('now')),
          updated_at DATETIME DEFAULT (datetime('now')),
          FOREIGN KEY (model_id) REFERENCES models(id) ON DELETE CASCADE
        )
      `);
    }
  },
  {
    // Login tokens carry the account's token_version. Changing or resetting the password
    // raises it, so every login and API key made before stops working. An older LayerLoft
    // can't open a database that has this column filled in by a newer one.
    version: 9,
    name: 'user-token-version',
    up(db) {
      db.run('ALTER TABLE users ADD COLUMN token_version INTEGER NOT NULL DEFAULT 0');
    }
  },
  {
    // Logging out ends that login for good: its id (jti) is kept here until the login
    // would have run out anyway. An older LayerLoft can't open a database with this
    // table in it.
    version: 10,
    name: 'revoked-logins',
    up(db) {
      db.run('CREATE TABLE revoked_logins (jti TEXT PRIMARY KEY, expires_at INTEGER NOT NULL)');
    }
  },
  {
    // A description the AI suggested for a model, kept next to its tags until it is
    // accepted or ignored. An older LayerLoft can't open a database that has this column.
    version: 11,
    name: 'ai-suggestion-description',
    up(db) {
      db.run('ALTER TABLE ai_suggestions ADD COLUMN description TEXT');
    }
  },
  {
    // Settings that belong to one account (#67, from #168), starting with each
    // person's own printers. The printers saved so far (the 'printers' system
    // setting, which every admin shared) become the Owner's, as the Owner asked:
    // nobody else can see or use them. Every saved role that may change the site's
    // settings gets the new permission to add printers of its own, which only admins
    // have by default. An older
    // LayerLoft can't open a database with this table in it.
    version: 12,
    name: 'user-settings-printers',
    up(db) {
      db.run(`
        CREATE TABLE user_settings (
          user_id INTEGER NOT NULL,
          key TEXT NOT NULL,
          value TEXT,
          updated_at DATETIME DEFAULT (datetime('now')),
          PRIMARY KEY (user_id, key),
          FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
        )
      `);
      const value = res => (res.length && res[0].values.length ? res[0].values[0][0] : null);
      const printers = value(db.exec("SELECT value FROM system_settings WHERE key = 'printers'"));
      // The Owner (role 'owner'); a database from before 4.5.x calls it the admin with ID 1.
      const owner = value(db.exec("SELECT id FROM users ORDER BY CASE WHEN role = 'owner' THEN 0 ELSE 1 END, id LIMIT 1"));
      if (printers != null && owner != null) {
        db.run("INSERT INTO user_settings (user_id, key, value) VALUES (?, 'printers', ?)", [owner, printers]);
        db.run("DELETE FROM system_settings WHERE key = 'printers'");
      }
      const roles = value(db.exec("SELECT value FROM system_settings WHERE key = 'roles_list'"));
      if (roles) {
        let list = null;
        try { list = JSON.parse(roles); } catch (e) { list = null; }
        if (Array.isArray(list)) {
          // Only roles that may change the site's settings (the admins) may add printers of
          // their own at first (the Owner's choice, #67); the Owner can give it to others.
          const next = list.map(r => (r && Array.isArray(r.permissions) && r.permissions.includes('manageSettings') && !r.permissions.includes('addOwnPrinters')
            ? { ...r, permissions: [...r.permissions, 'addOwnPrinters'] }
            : r));
          db.run("UPDATE system_settings SET value = ? WHERE key = 'roles_list'", [JSON.stringify(next)]);
        }
      }
    }
  },
  {
    // Each person's own AI providers and keys (#67): the AI provider settings saved
    // before 5.0 (on/off, order, models, the Ollama address and the API keys) become the
    // Owner's own. The question's texts, the limit and "Suggest tags for new uploads"
    // stay the site's. Every saved role that may add models may now add its own keys.
    // (The Thingiverse token is in a file; the server moves it when it starts.)
    version: 13,
    name: 'user-settings-ai-keys',
    up(db) {
      const value = res => (res.length && res[0].values.length ? res[0].values[0][0] : null);
      const owner = value(db.exec("SELECT id FROM users ORDER BY CASE WHEN role = 'owner' THEN 0 ELSE 1 END, id LIMIT 1"));
      const personal = "(key IN ('ai_provider_order', 'ai_ollama_url') OR ((key GLOB 'ai_*_enabled' OR key GLOB 'ai_*_model' OR key GLOB 'ai_*_api_key') AND substr(key, 1, 10) <> 'ai_prompt_' AND key <> 'ai_suggest_new_uploads'))";
      if (owner != null) {
        db.run(`INSERT OR REPLACE INTO user_settings (user_id, key, value) SELECT ?, key, value FROM system_settings WHERE ${personal}`, [owner]);
      }
      db.run(`DELETE FROM system_settings WHERE ${personal}`);
      const roles = value(db.exec("SELECT value FROM system_settings WHERE key = 'roles_list'"));
      if (roles) {
        let list = null;
        try { list = JSON.parse(roles); } catch (e) { list = null; }
        if (Array.isArray(list)) {
          const next = list.map(r => (r && Array.isArray(r.permissions) && r.permissions.includes('upload') && !r.permissions.includes('addOwnKeys')
            ? { ...r, permissions: [...r.permissions, 'addOwnKeys'] }
            : r));
          db.run("UPDATE system_settings SET value = ? WHERE key = 'roles_list'", [JSON.stringify(next)]);
        }
      }
    }
  }
];

/**
 * Migration numbers that another feature of the same release has taken on its own
 * branch and that are not in this list yet. The no-gaps test counts them, so a
 * branch can use the number after them. Remove a number here once its migration
 * is in MIGRATIONS.
 */
const RESERVED_VERSIONS = [];

function ensureMigrationsTable(db) {
  db.run(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at DATETIME DEFAULT (datetime('now'))
    )
  `);
}

/** Highest migration number recorded in the database (0 for a database made before migrations). */
function getSchemaVersion(db) {
  if (!tableExists(db, 'schema_migrations')) return 0;
  const res = db.exec('SELECT MAX(version) FROM schema_migrations');
  const v = res.length ? res[0].values[0][0] : null;
  return v == null ? 0 : Number(v);
}

function latestVersion(migrations = MIGRATIONS) {
  return migrations.reduce((max, m) => Math.max(max, m.version), 0);
}

/** Migrations that have not been applied to this database yet, in order. */
function pendingMigrations(db, migrations = MIGRATIONS) {
  if (!tableExists(db, 'schema_migrations')) return [...migrations].sort((a, b) => a.version - b.version);
  const res = db.exec('SELECT version FROM schema_migrations');
  const applied = new Set(res.length ? res[0].values.map(r => Number(r[0])) : []);
  return migrations.filter(m => !applied.has(m.version)).sort((a, b) => a.version - b.version);
}

/**
 * Applies every pending migration in order. Each one runs in its own transaction:
 * if it fails, that migration is rolled back, nothing after it runs, and an error
 * is thrown so the server does not start on a half-upgraded database.
 *
 * Options:
 *  - migrations: the list to apply (tests pass their own)
 *  - beforeApply(pending, fromVersion): called once before the first pending
 *    migration runs, for example to back up the database file
 *  - log: function for progress messages
 *
 * Returns { from, to, applied: [versions] }.
 */
function runMigrations(db, { migrations = MIGRATIONS, beforeApply = null, log = () => {} } = {}) {
  const versions = migrations.map(m => m.version);
  if (new Set(versions).size !== versions.length) {
    throw new Error('Migration list has duplicate version numbers');
  }

  const from = getSchemaVersion(db);
  const latest = latestVersion(migrations);
  if (from > latest) {
    throw new Error(`This database is at schema version ${from}, but this copy of LayerLoft only knows up to version ${latest}. It was probably opened by a newer LayerLoft. Update LayerLoft, or restore a backup made for this version.`);
  }

  ensureMigrationsTable(db);
  const pending = pendingMigrations(db, migrations);
  if (!pending.length) return { from, to: from, applied: [] };

  if (beforeApply) beforeApply(pending, from);

  const applied = [];
  for (const m of pending) {
    log(`Applying database migration ${m.version} (${m.name})`);
    db.run('BEGIN');
    try {
      m.up(db);
      db.run('INSERT INTO schema_migrations (version, name) VALUES (?, ?)', [m.version, m.name]);
      db.run('COMMIT');
      applied.push(m.version);
    } catch (err) {
      try { db.run('ROLLBACK'); } catch (e) { /* already rolled back */ }
      const wrapped = new Error(`Database migration ${m.version} (${m.name}) failed and was rolled back: ${err.message}`);
      wrapped.cause = err;
      wrapped.appliedBeforeFailure = applied;
      throw wrapped;
    }
  }
  return { from, to: getSchemaVersion(db), applied };
}

module.exports = {
  MIGRATIONS,
  RESERVED_VERSIONS,
  GYROIDVAULT_DEFAULT_CATEGORIES,
  runMigrations,
  getSchemaVersion,
  latestVersion,
  pendingMigrations,
  tableColumns,
  tableExists
};
