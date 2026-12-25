'use strict';

const crypto = require('crypto');
const path = require('path');
const { decompressStoredBlob } = require('./file-optimizer');

const DEFAULT_PERMANENT_BUCKET = 'semester_library_blobs';
const DEFAULT_STAGING_BUCKET = 'library_uploads_staging';
const DEFAULT_LEGACY_LIBRARY_BUCKET = 'library_files';

let _overrideStorageClient = null;
const _ensuredBuckets = new Set();

function setStorageClientForTests(client) {
  _overrideStorageClient = client || null;
  _ensuredBuckets.clear();
}

function getBlobWriteTarget() {
  const raw = String(process.env.BLOB_WRITE_TARGET || 'postgres_bytea').trim().toLowerCase();
  return raw === 'supabase' ? 'supabase' : 'postgres_bytea';
}

function getPermanentBucket() {
  return String(process.env.SUPABASE_STORAGE_BUCKET || DEFAULT_PERMANENT_BUCKET).trim() || DEFAULT_PERMANENT_BUCKET;
}

function getStagingBucket() {
  return String(process.env.SUPABASE_STAGING_BUCKET || DEFAULT_STAGING_BUCKET).trim() || DEFAULT_STAGING_BUCKET;
}

function getLegacyLibraryBucket() {
  return String(process.env.SUPABASE_LEGACY_LIBRARY_BUCKET || DEFAULT_LEGACY_LIBRARY_BUCKET).trim() || DEFAULT_LEGACY_LIBRARY_BUCKET;
}

function computeSha256(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

function buildBlobKey(filename) {
  const safe = path.basename(String(filename || ''));
  return `blobs/${safe}`;
}

function getStorageClient(overrideClient = null) {
  if (overrideClient) return overrideClient;
  if (_overrideStorageClient) return _overrideStorageClient;
  if (process.env.QA_MODE === 'true') return null;
  try {
    const { getSupabaseAdminClient } = require('./supabase');
    return getSupabaseAdminClient();
  } catch (_) {
    return null;
  }
}

function logStorageEvent(level, event, details = {}) {
  const entry = {
    ts: new Date().toISOString(),
    component: 'blob-storage',
    event,
    ...details
  };
  const line = `[BlobStorage] ${JSON.stringify(entry)}`;
  if (level === 'error') console.error(line);
  else if (level === 'warn') console.warn(line);
  else if (process.env.NODE_ENV !== 'test') console.log(line);
}

async function normalizeBlobData(data) {
  if (!data) return null;
  if (Buffer.isBuffer(data)) return data;
  if (data instanceof Uint8Array) return Buffer.from(data);
  if (typeof data.arrayBuffer === 'function') {
    const ab = await data.arrayBuffer();
    return Buffer.from(ab);
  }
  return Buffer.from(data);
}

function isNotFoundError(err) {
  if (!err) return false;
  const status = Number(err.statusCode || err.status || 0);
  if (status === 404 || status === 400) {
    const msg = String(err.message || err.error || '').toLowerCase();
    if (status === 404 || msg.includes('not found') || msg.includes('object not found') || msg.includes('no such')) {
      return true;
    }
  }
  const msg = String(err.message || '').toLowerCase();
  return msg.includes('object not found') || msg.includes('not_found') || msg.includes('404');
}

function isBucketNotFoundError(err) {
  if (!err) return false;
  const msg = String(err.message || err.error || '').toLowerCase();
  const status = Number(err.statusCode || err.status || 0);
  if (msg.includes('bucket') && (msg.includes('not found') || msg.includes('does not exist') || msg.includes('no such'))) {
    return true;
  }
  if (msg.includes('related resource does not exist')) {
    return true;
  }
  return status === 404 && (msg.includes('bucket') || msg.includes('related resource'));
}

async function ensurePrivateBucket(client, bucket) {
  if (!client || !client.storage || !bucket) return false;
  if (_ensuredBuckets.has(bucket)) return true;
  if (typeof client.storage.createBucket !== 'function') return false;
  const { error } = await client.storage.createBucket(bucket, { public: false });
  if (error) {
    const status = Number(error.statusCode || error.status || 0);
    const msg = String(error.message || error.error || '').toLowerCase();
    if (status === 409 || msg.includes('already exists') || msg.includes('duplicate')) {
      _ensuredBuckets.add(bucket);
      return true;
    }
    logStorageEvent('warn', 'ensure_bucket_failed', { bucket, error: error.message || String(error) });
    return false;
  }
  _ensuredBuckets.add(bucket);
  logStorageEvent('info', 'ensure_bucket_created', { bucket, public: false });
  return true;
}

async function uploadObject({ bucket, key, buffer, contentType = 'application/octet-stream', upsert = true, storageClient = null }) {
  const client = getStorageClient(storageClient);
  if (!client || !client.storage) {
    const err = new Error('Supabase storage admin client is not configured.');
    err.code = 'STORAGE_UNAVAILABLE';
    throw err;
  }
  let { error } = await client.storage.from(bucket).upload(key, buffer, {
    contentType,
    upsert,
    cacheControl: '3600'
  });
  if (error && isBucketNotFoundError(error)) {
    const created = await ensurePrivateBucket(client, bucket);
    if (created) {
      ({ error } = await client.storage.from(bucket).upload(key, buffer, {
        contentType,
        upsert,
        cacheControl: '3600'
      }));
    }
  }
  if (error) {
    const wrapped = new Error(`Supabase upload failed (${bucket}/${key}): ${error.message || error}`);
    wrapped.code = 'STORAGE_UPLOAD_FAILED';
    wrapped.cause = error;
    throw wrapped;
  }
  return { bucket, key, size: buffer.length };
}

async function downloadObject({ bucket, key, storageClient = null }) {
  const client = getStorageClient(storageClient);
  if (!client || !client.storage) {
    const err = new Error('Supabase storage admin client is not configured.');
    err.code = 'STORAGE_UNAVAILABLE';
    throw err;
  }
  const { data, error } = await client.storage.from(bucket).download(key);
  if (error) {
    if (isNotFoundError(error)) return null;
    const wrapped = new Error(`Supabase download failed (${bucket}/${key}): ${error.message || error}`);
    wrapped.code = 'STORAGE_DOWNLOAD_FAILED';
    wrapped.cause = error;
    throw wrapped;
  }
  const buffer = await normalizeBlobData(data);
  if (!buffer) return null;
  return {
    buffer,
    contentType: (data && data.type) || null
  };
}

async function deleteObject({ bucket, key, storageClient = null }) {
  const client = getStorageClient(storageClient);
  if (!client || !client.storage) return false;
  try {
    const { error } = await client.storage.from(bucket).remove([key]);
    if (error && !isNotFoundError(error)) {
      logStorageEvent('warn', 'storage_delete_failed', { bucket, key, error: error.message || String(error) });
      return false;
    }
    return true;
  } catch (err) {
    logStorageEvent('warn', 'storage_delete_exception', { bucket, key, error: err.message });
    return false;
  }
}

async function createSignedUploadUrl({ bucket, key, storageClient = null }) {
  const client = getStorageClient(storageClient);
  if (!client || !client.storage) {
    const err = new Error('Supabase storage admin client is not configured.');
    err.code = 'STORAGE_UNAVAILABLE';
    throw err;
  }
  let { data, error } = await client.storage.from(bucket).createSignedUploadUrl(key);
  if ((error || !data) && isBucketNotFoundError(error)) {
    const created = await ensurePrivateBucket(client, bucket);
    if (created) {
      ({ data, error } = await client.storage.from(bucket).createSignedUploadUrl(key));
    }
  }
  if (error || !data) {
    const wrapped = new Error(`Failed to create signed upload URL (${bucket}/${key}): ${error?.message || 'empty response'}`);
    wrapped.code = 'SIGNED_UPLOAD_URL_FAILED';
    wrapped.cause = error;
    throw wrapped;
  }
  return {
    signedUrl: data.signedUrl,
    token: data.token,
    path: data.path || key,
    bucket
  };
}

async function createSignedDownloadUrl({ bucket, key, expiresIn = 120, downloadName = null, storageClient = null }) {
  const client = getStorageClient(storageClient);
  if (!client || !client.storage) {
    const err = new Error('Supabase storage admin client is not configured.');
    err.code = 'STORAGE_UNAVAILABLE';
    throw err;
  }
  const opts = downloadName ? { download: downloadName } : undefined;
  const { data, error } = await client.storage.from(bucket).createSignedUrl(key, expiresIn, opts);
  if (error || !data || !data.signedUrl) {
    const wrapped = new Error(`Failed to create signed download URL (${bucket}/${key}): ${error?.message || 'empty response'}`);
    wrapped.code = 'SIGNED_DOWNLOAD_URL_FAILED';
    wrapped.cause = error;
    throw wrapped;
  }
  return {
    signedUrl: data.signedUrl,
    expiresIn,
    expiresAt: Date.now() + expiresIn * 1000
  };
}

let _pgStorageSchemaEnsured = false;

/**
 * Ensures storage migration & upload_intents schema exists (idempotent, non-destructive).
 */
async function ensureStorageSchema(db) {
  if (!db) return;
  const execFn = typeof db.exec === 'function' ? db.exec.bind(db) : (sql) => db.query(sql);
  const isPg = Boolean(db.isPostgres);

  if (isPg) {
    if (process.env.NODE_ENV !== 'test' && _pgStorageSchemaEnsured) {
      return;
    }
    await execFn(`
      ALTER TABLE file_blobs ADD COLUMN IF NOT EXISTS storage_provider TEXT NOT NULL DEFAULT 'postgres_bytea';
      ALTER TABLE file_blobs ADD COLUMN IF NOT EXISTS storage_bucket TEXT;
      ALTER TABLE file_blobs ADD COLUMN IF NOT EXISTS storage_key TEXT;
      ALTER TABLE file_blobs ADD COLUMN IF NOT EXISTS sha256 TEXT;
      ALTER TABLE file_blobs ADD COLUMN IF NOT EXISTS migration_status TEXT NOT NULL DEFAULT 'pending';
      ALTER TABLE file_blobs ADD COLUMN IF NOT EXISTS migration_attempts INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE file_blobs ADD COLUMN IF NOT EXISTS migration_error TEXT;
      ALTER TABLE file_blobs ADD COLUMN IF NOT EXISTS migrated_at TIMESTAMPTZ;
      ALTER TABLE file_blobs ADD COLUMN IF NOT EXISTS verified_at TIMESTAMPTZ;
      ALTER TABLE file_blobs ADD COLUMN IF NOT EXISTS original_size BIGINT;
      ALTER TABLE file_blobs ADD COLUMN IF NOT EXISTS stored_size BIGINT;
      ALTER TABLE file_blobs ADD COLUMN IF NOT EXISTS compression_method TEXT NOT NULL DEFAULT 'none';
      CREATE INDEX IF NOT EXISTS idx_file_blobs_migration_status ON file_blobs (migration_status, id);

      DO $$
      BEGIN
        IF to_regclass('files') IS NOT NULL THEN
          ALTER TABLE files ADD COLUMN IF NOT EXISTS sort_order INTEGER DEFAULT 0;
          ALTER TABLE files ADD COLUMN IF NOT EXISTS original_size BIGINT;
          ALTER TABLE files ADD COLUMN IF NOT EXISTS stored_size BIGINT;
          ALTER TABLE files ADD COLUMN IF NOT EXISTS compression_method TEXT DEFAULT 'none';
          ALTER TABLE files ADD COLUMN IF NOT EXISTS mime_type TEXT;
          IF EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_schema = current_schema() AND table_name = 'files' AND column_name = 'subject' AND data_type = 'character varying'
          ) THEN
            ALTER TABLE files ALTER COLUMN subject TYPE TEXT;
          END IF;
          IF EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_schema = current_schema() AND table_name = 'files' AND column_name = 'chapter' AND data_type = 'character varying'
          ) THEN
            ALTER TABLE files ALTER COLUMN chapter TYPE TEXT;
          END IF;
          IF EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_schema = current_schema() AND table_name = 'files' AND column_name = 'semester' AND data_type = 'character varying'
          ) THEN
            ALTER TABLE files ALTER COLUMN semester TYPE TEXT;
          END IF;
          IF EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_schema = current_schema() AND table_name = 'files' AND column_name = 'title' AND data_type = 'character varying'
          ) THEN
            ALTER TABLE files ALTER COLUMN title TYPE TEXT;
          END IF;
          IF EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_schema = current_schema() AND table_name = 'files' AND column_name = 'originalname' AND data_type = 'character varying'
          ) THEN
            ALTER TABLE files ALTER COLUMN originalname TYPE TEXT;
          END IF;
          IF EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_schema = current_schema() AND table_name = 'files' AND column_name = 'storedname' AND data_type = 'character varying'
          ) THEN
            ALTER TABLE files ALTER COLUMN storedname TYPE TEXT;
          END IF;
          IF EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_schema = current_schema() AND table_name = 'files' AND column_name = 'previewname' AND data_type = 'character varying'
          ) THEN
            ALTER TABLE files ALTER COLUMN previewname TYPE TEXT;
          END IF;
        END IF;
      END $$;

      CREATE TABLE IF NOT EXISTS upload_intents (
        id TEXT PRIMARY KEY,
        student_id TEXT NOT NULL,
        stored_name TEXT NOT NULL UNIQUE,
        staging_bucket TEXT NOT NULL,
        staging_key TEXT NOT NULL,
        original_name TEXT NOT NULL,
        declared_size BIGINT NOT NULL,
        subject TEXT,
        semester TEXT,
        status TEXT NOT NULL DEFAULT 'pending',
        expires_at TIMESTAMPTZ NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
        committed_at TIMESTAMPTZ
      );
      CREATE INDEX IF NOT EXISTS idx_upload_intents_student_status ON upload_intents (student_id, status);
      CREATE INDEX IF NOT EXISTS idx_upload_intents_expires ON upload_intents (expires_at);
    `);
    _pgStorageSchemaEnsured = true;
  } else {
    const blobCols = await db.all('PRAGMA table_info(file_blobs)');
    const colNames = (blobCols || []).map(c => String(c.name || '').toLowerCase());
    if (colNames.length > 0) {
      if (!colNames.includes('storage_provider')) await execFn("ALTER TABLE file_blobs ADD COLUMN storage_provider TEXT NOT NULL DEFAULT 'postgres_bytea';");
      if (!colNames.includes('storage_bucket')) await execFn('ALTER TABLE file_blobs ADD COLUMN storage_bucket TEXT;');
      if (!colNames.includes('storage_key')) await execFn('ALTER TABLE file_blobs ADD COLUMN storage_key TEXT;');
      if (!colNames.includes('sha256')) await execFn('ALTER TABLE file_blobs ADD COLUMN sha256 TEXT;');
      if (!colNames.includes('migration_status')) await execFn("ALTER TABLE file_blobs ADD COLUMN migration_status TEXT NOT NULL DEFAULT 'pending';");
      if (!colNames.includes('migration_attempts')) await execFn('ALTER TABLE file_blobs ADD COLUMN migration_attempts INTEGER NOT NULL DEFAULT 0;');
      if (!colNames.includes('migration_error')) await execFn('ALTER TABLE file_blobs ADD COLUMN migration_error TEXT;');
      if (!colNames.includes('migrated_at')) await execFn('ALTER TABLE file_blobs ADD COLUMN migrated_at TEXT;');
      if (!colNames.includes('verified_at')) await execFn('ALTER TABLE file_blobs ADD COLUMN verified_at TEXT;');
      if (!colNames.includes('original_size')) await execFn('ALTER TABLE file_blobs ADD COLUMN original_size INTEGER;');
      if (!colNames.includes('stored_size')) await execFn('ALTER TABLE file_blobs ADD COLUMN stored_size INTEGER;');
      if (!colNames.includes('compression_method')) await execFn("ALTER TABLE file_blobs ADD COLUMN compression_method TEXT NOT NULL DEFAULT 'none';");
      await execFn('CREATE INDEX IF NOT EXISTS idx_file_blobs_migration_status ON file_blobs (migration_status, id);');
    }

    const fileCols = await db.all('PRAGMA table_info(files)');
    const fileColNames = (fileCols || []).map(c => String(c.name || '').toLowerCase());
    if (fileColNames.length > 0) {
      if (!fileColNames.includes('sort_order')) await execFn('ALTER TABLE files ADD COLUMN sort_order INTEGER DEFAULT 0;');
      if (!fileColNames.includes('original_size')) await execFn('ALTER TABLE files ADD COLUMN original_size INTEGER;');
      if (!fileColNames.includes('stored_size')) await execFn('ALTER TABLE files ADD COLUMN stored_size INTEGER;');
      if (!fileColNames.includes('compression_method')) await execFn("ALTER TABLE files ADD COLUMN compression_method TEXT DEFAULT 'none';");
      if (!fileColNames.includes('mime_type')) await execFn('ALTER TABLE files ADD COLUMN mime_type TEXT;');
    }

    await execFn(`
      CREATE TABLE IF NOT EXISTS upload_intents (
        id TEXT PRIMARY KEY,
        student_id TEXT NOT NULL,
        stored_name TEXT NOT NULL UNIQUE,
        staging_bucket TEXT NOT NULL,
        staging_key TEXT NOT NULL,
        original_name TEXT NOT NULL,
        declared_size INTEGER NOT NULL,
        subject TEXT,
        semester TEXT,
        status TEXT NOT NULL DEFAULT 'pending',
        expires_at TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        committed_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_upload_intents_student_status ON upload_intents (student_id, status);
      CREATE INDEX IF NOT EXISTS idx_upload_intents_expires ON upload_intents (expires_at);
    `);
  }
}

/**
 * Unified blob write across all modules.
 * Respects BLOB_WRITE_TARGET ('supabase' vs 'postgres_bytea') with safe fallback.
 */
async function saveBlob(db, filename, buffer, mimeType = 'application/octet-stream', meta = {}, options = {}) {
  const baseName = path.basename(String(filename || ''));
  const now = new Date().toISOString();
  const payload = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer || '');
  const storedSize = Number.isFinite(meta.storedSize) ? meta.storedSize : payload.length;
  const originalSize = Number.isFinite(meta.originalSize) ? meta.originalSize : storedSize;
  const compressionMethod = String(meta.compressionMethod || 'none');
  const sha256 = meta.sha256 || computeSha256(payload);
  const target = options.writeTarget || getBlobWriteTarget();
  const bucket = options.bucket || getPermanentBucket();
  const key = options.storageKey || buildBlobKey(baseName);

  let storageProvider = 'postgres_bytea';
  let storageBucket = null;
  let storageKey = null;
  let migrationStatus = 'pending';
  let dbFileData = payload;

  if (target === 'supabase') {
    try {
      await uploadObject({
        bucket,
        key,
        buffer: payload,
        contentType: mimeType,
        upsert: true,
        storageClient: options.storageClient || null
      });
      storageProvider = 'supabase';
      storageBucket = bucket;
      storageKey = key;
      migrationStatus = 'verified';
      // Store empty sentinel buffer to satisfy legacy NOT NULL constraints without storing binary payload in Neon
      dbFileData = Buffer.alloc(0);
    } catch (uploadErr) {
      if (options.strictSupabase) throw uploadErr;
      logStorageEvent('warn', 'supabase_write_fallback_to_bytea', {
        filename: baseName,
        bucket,
        key,
        error: uploadErr.message
      });
    }
  }

  const runFn = db.run.bind(db);
  const isPg = Boolean(db.isPostgres);
  try {
    if (isPg) {
      await runFn(`
        INSERT INTO file_blobs (
          filename, mimeType, fileData, createdAt, original_size, stored_size, compression_method,
          storage_provider, storage_bucket, storage_key, sha256, migration_status, verified_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (filename) DO UPDATE SET
          fileData = EXCLUDED.fileData,
          mimeType = EXCLUDED.mimeType,
          original_size = EXCLUDED.original_size,
          stored_size = EXCLUDED.stored_size,
          compression_method = EXCLUDED.compression_method,
          storage_provider = EXCLUDED.storage_provider,
          storage_bucket = EXCLUDED.storage_bucket,
          storage_key = EXCLUDED.storage_key,
          sha256 = EXCLUDED.sha256,
          migration_status = EXCLUDED.migration_status,
          verified_at = EXCLUDED.verified_at
      `, baseName, mimeType, dbFileData, now, originalSize, storedSize, compressionMethod,
        storageProvider, storageBucket, storageKey, sha256, migrationStatus,
        migrationStatus === 'verified' ? now : null);
    } else {
      await runFn(`
        INSERT OR REPLACE INTO file_blobs (
          filename, mimeType, fileData, createdAt, original_size, stored_size, compression_method,
          storage_provider, storage_bucket, storage_key, sha256, migration_status, verified_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `, baseName, mimeType, dbFileData, now, originalSize, storedSize, compressionMethod,
        storageProvider, storageBucket, storageKey, sha256, migrationStatus,
        migrationStatus === 'verified' ? now : null);
    }
  } catch (colErr) {
    // Fallback for minimal test fixtures where storage/compression columns do not exist
    try {
      if (isPg) {
        await runFn(`
          INSERT INTO file_blobs (filename, mimeType, fileData, createdAt, original_size, stored_size, compression_method)
          VALUES (?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT (filename) DO UPDATE SET fileData = EXCLUDED.fileData, mimeType = EXCLUDED.mimeType,
            original_size = EXCLUDED.original_size, stored_size = EXCLUDED.stored_size, compression_method = EXCLUDED.compression_method
        `, baseName, mimeType, payload, now, originalSize, storedSize, compressionMethod);
      } else {
        await runFn(`
          INSERT OR REPLACE INTO file_blobs (filename, mimeType, fileData, createdAt, original_size, stored_size, compression_method)
          VALUES (?, ?, ?, ?, ?, ?, ?)
        `, baseName, mimeType, payload, now, originalSize, storedSize, compressionMethod);
      }
    } catch (_) {
      if (isPg) {
        await runFn(`
          INSERT INTO file_blobs (filename, mimeType, fileData, createdAt)
          VALUES (?, ?, ?, ?)
          ON CONFLICT (filename) DO UPDATE SET fileData = EXCLUDED.fileData, mimeType = EXCLUDED.mimeType
        `, baseName, mimeType, payload, now);
      } else {
        await runFn(`
          INSERT OR REPLACE INTO file_blobs (filename, mimeType, fileData, createdAt)
          VALUES (?, ?, ?, ?)
        `, baseName, mimeType, payload, now);
      }
    }
  }

  return {
    ok: true,
    filename: baseName,
    storageProvider,
    storageBucket,
    storageKey,
    sha256,
    originalSize,
    storedSize,
    compressionMethod
  };
}

/**
 * Unified dual-read blob retrieval across all modules.
 * 1. If storage_provider is 'supabase' or 'dual' and storage_key is present, reads from Supabase Storage + verifies SHA-256.
 * 2. If Supabase object is missing or errors, falls back to legacy BYTEA fileData if present.
 * 3. Transparently gunzips when compression_method === 'gzip'.
 */
async function readBlob(db, filename, options = {}) {
  const baseName = path.basename(String(filename || ''));
  if (!baseName) return null;

  let row = null;
  const queryOne = typeof db.get === 'function'
    ? (sql, param) => db.get(sql, param)
    : async (sql, param) => {
        const pgSql = sql.replace('?', '$1');
        const res = await db.query(pgSql, [param]);
        return res.rows ? res.rows[0] : null;
      };

  try {
    row = await queryOne(
      'SELECT mimeType, fileData, original_size, stored_size, compression_method, storage_provider, storage_bucket, storage_key, sha256 FROM file_blobs WHERE filename = ?',
      baseName
    );
  } catch (_) {
    try {
      row = await queryOne(
        'SELECT mimeType, fileData, original_size, stored_size, compression_method FROM file_blobs WHERE filename = ?',
        baseName
      );
    } catch (__) {
      row = await queryOne(
        'SELECT mimeType, fileData FROM file_blobs WHERE filename = ?',
        baseName
      );
    }
  }

  if (!row) return null;

  const mimeType = row.mimetype || row.mimeType || 'application/octet-stream';
  const compressionMethod = row.compression_method || row.compressionMethod || 'none';
  const storageProvider = row.storage_provider || row.storageProvider || 'postgres_bytea';
  const storageBucket = row.storage_bucket || row.storageBucket || getPermanentBucket();
  const storageKey = row.storage_key || row.storageKey || null;
  const expectedSha256 = row.sha256 || null;
  const rawLegacy = row.filedata || row.fileData || null;
  const legacyBuf = rawLegacy ? Buffer.from(rawLegacy) : null;
  const hasLegacyBytes = Boolean(legacyBuf && legacyBuf.length > 0);

  let rawBytes = null;
  let source = 'postgres_bytea';

  if ((storageProvider === 'supabase' || storageProvider === 'dual') && storageKey) {
    try {
      const downloaded = await downloadObject({
        bucket: storageBucket,
        key: storageKey,
        storageClient: options.storageClient || null
      });
      if (downloaded && downloaded.buffer && downloaded.buffer.length > 0) {
        if (expectedSha256) {
          const actualSha = computeSha256(downloaded.buffer);
          if (actualSha !== expectedSha256) {
            logStorageEvent('error', 'sha256_mismatch_on_read', {
              filename: baseName,
              bucket: storageBucket,
              key: storageKey,
              expectedSha256,
              actualSha
            });
            if (!hasLegacyBytes) {
              const err = new Error(`Integrity check failed for ${baseName}`);
              err.code = 'CHECKSUM_MISMATCH';
              throw err;
            }
          } else {
            rawBytes = downloaded.buffer;
            source = 'supabase';
          }
        } else {
          rawBytes = downloaded.buffer;
          source = 'supabase';
        }
      } else {
        logStorageEvent('warn', 'supabase_object_missing_on_read', {
          filename: baseName,
          bucket: storageBucket,
          key: storageKey,
          hasLegacyFallback: hasLegacyBytes
        });
      }
    } catch (err) {
      if (err.code === 'CHECKSUM_MISMATCH' && !hasLegacyBytes) throw err;
      logStorageEvent('warn', 'supabase_read_fallback_triggered', {
        filename: baseName,
        bucket: storageBucket,
        key: storageKey,
        hasLegacyFallback: hasLegacyBytes,
        error: err.message
      });
    }
  }

  if (!rawBytes && hasLegacyBytes) {
    rawBytes = legacyBuf;
    source = 'postgres_bytea';
  }

  if (!rawBytes) return null;

  let fileData = rawBytes;
  if (compressionMethod === 'gzip') {
    fileData = await decompressStoredBlob(rawBytes, compressionMethod);
  }

  return {
    mimeType,
    fileData,
    originalSize: Number(row.original_size ?? row.originalSize ?? fileData.length),
    storedSize: Number(row.stored_size ?? row.storedSize ?? rawBytes.length),
    compressionMethod,
    storageProvider,
    storageBucket,
    storageKey,
    sha256: expectedSha256,
    source
  };
}

/**
 * Centralized deletion: removes Supabase Storage object (if mapped) and file_blobs row.
 */
async function deleteBlob(db, filename, options = {}) {
  const baseName = path.basename(String(filename || ''));
  if (!baseName) return false;

  try {
    let row = null;
    try {
      row = await db.get('SELECT storage_bucket, storage_key FROM file_blobs WHERE filename = ?', baseName);
    } catch (_) {}

    if (row && (row.storage_key || row.storageKey)) {
      await deleteObject({
        bucket: row.storage_bucket || row.storageBucket || getPermanentBucket(),
        key: row.storage_key || row.storageKey,
        storageClient: options.storageClient || null
      });
    }

    if (options.alsoDeleteLegacyBucket) {
      await deleteObject({
        bucket: getLegacyLibraryBucket(),
        key: baseName,
        storageClient: options.storageClient || null
      });
    }

    await db.run('DELETE FROM file_blobs WHERE filename = ?', baseName);
    return true;
  } catch (err) {
    logStorageEvent('error', 'delete_blob_failed', { filename: baseName, error: err.message });
    return false;
  }
}

module.exports = {
  DEFAULT_PERMANENT_BUCKET,
  DEFAULT_STAGING_BUCKET,
  DEFAULT_LEGACY_LIBRARY_BUCKET,
  setStorageClientForTests,
  getBlobWriteTarget,
  getPermanentBucket,
  getStagingBucket,
  getLegacyLibraryBucket,
  computeSha256,
  buildBlobKey,
  getStorageClient,
  uploadObject,
  downloadObject,
  deleteObject,
  createSignedUploadUrl,
  createSignedDownloadUrl,
  ensureStorageSchema,
  saveBlob,
  readBlob,
  deleteBlob
};
