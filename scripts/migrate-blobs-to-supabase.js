#!/usr/bin/env node
'use strict';

/**
 * Zero-Downtime Neon `file_blobs` BYTEA -> Supabase Storage Migration Tool
 *
 * SAFETY GUARANTEES:
 * - Never drops tables, never clears `fileData`, and never deletes legacy blobs.
 * - Idempotent & resumable via cursor-based batch pagination (`id > cursor`).
 * - Independent SHA-256 + byte-length verification pass required before marking `verified`.
 * - Defaults to `--dry-run` when invoked without `--migrate` or `--verify-only`.
 *
 * Usage:
 *   node scripts/migrate-blobs-to-supabase.js --dry-run
 *   node scripts/migrate-blobs-to-supabase.js --status
 *   node scripts/migrate-blobs-to-supabase.js --migrate --batch-size=25 --max-retries=5
 *   node scripts/migrate-blobs-to-supabase.js --verify-only --batch-size=25
 */

const path = require('path');
const blobStorage = require('../lib/blob-storage');

async function getMigrationReport(db) {
  await blobStorage.ensureStorageSchema(db);
  const lengthFn = db.isPostgres ? 'OCTET_LENGTH(fileData)' : 'LENGTH(fileData)';
  const summaryRows = await db.all(`
    SELECT
      COALESCE(migration_status, 'pending') AS migration_status,
      COALESCE(storage_provider, 'postgres_bytea') AS storage_provider,
      COUNT(*) AS row_count,
      COALESCE(SUM(${lengthFn}), 0) AS bytea_bytes,
      COALESCE(SUM(COALESCE(stored_size, ${lengthFn}, 0)), 0) AS stored_bytes,
      COALESCE(SUM(COALESCE(original_size, stored_size, ${lengthFn}, 0)), 0) AS original_bytes
    FROM file_blobs
    GROUP BY COALESCE(migration_status, 'pending'), COALESCE(storage_provider, 'postgres_bytea')
    ORDER BY migration_status ASC, storage_provider ASC
  `);

  const totals = {
    totalRows: 0,
    pendingRows: 0,
    uploadedRows: 0,
    verifiedRows: 0,
    failedRows: 0,
    legacyByteaBytes: 0,
    storedBytes: 0,
    originalBytes: 0
  };

  for (const r of summaryRows || []) {
    const cnt = Number(r.row_count || 0);
    const status = String(r.migration_status || 'pending');
    totals.totalRows += cnt;
    totals.legacyByteaBytes += Number(r.bytea_bytes || 0);
    totals.storedBytes += Number(r.stored_bytes || 0);
    totals.originalBytes += Number(r.original_bytes || 0);
    if (status === 'pending') totals.pendingRows += cnt;
    else if (status === 'uploaded') totals.uploadedRows += cnt;
    else if (status === 'verified') totals.verifiedRows += cnt;
    else if (status === 'failed') totals.failedRows += cnt;
  }

  return {
    generatedAt: new Date().toISOString(),
    bucket: blobStorage.getPermanentBucket(),
    writeTarget: blobStorage.getBlobWriteTarget(),
    totals,
    breakdown: summaryRows || []
  };
}

async function runMigrationDryRun(db, { batchSize = 25, maxRetries = 5, startAfterId = 0 } = {}) {
  await blobStorage.ensureStorageSchema(db);
  const report = await getMigrationReport(db);
  const lengthFn = db.isPostgres ? 'OCTET_LENGTH(fileData)' : 'LENGTH(fileData)';
  const eligible = await db.all(`
    SELECT id, filename, mimeType, ${lengthFn} AS bytea_bytes,
           COALESCE(compression_method, 'none') AS compression_method,
           COALESCE(migration_status, 'pending') AS migration_status,
           COALESCE(migration_attempts, 0) AS migration_attempts
    FROM file_blobs
    WHERE id > ?
      AND COALESCE(migration_status, 'pending') IN ('pending', 'failed')
      AND COALESCE(migration_attempts, 0) < ?
      AND ${lengthFn} > 0
    ORDER BY id ASC
    LIMIT ?
  `, Number(startAfterId) || 0, Number(maxRetries) || 5, Number(batchSize) || 25);

  return {
    dryRun: true,
    ...report,
    nextBatchCount: (eligible || []).length,
    nextBatchSample: (eligible || []).slice(0, 10).map(r => ({
      id: Number(r.id),
      filename: r.filename,
      mimeType: r.mimeType || r.mimetype || 'application/octet-stream',
      byteaBytes: Number(r.bytea_bytes || 0),
      compressionMethod: r.compression_method || 'none',
      status: r.migration_status || 'pending',
      attempts: Number(r.migration_attempts || 0),
      targetKey: blobStorage.buildBlobKey(r.filename)
    }))
  };
}

/**
 * Idempotent, resumable cursor-based migration pass.
 * Uploads legacy BYTEA blobs to Supabase Storage and transitions rows to `storage_provider='dual'`,
 * `migration_status='uploaded'`. NEVER clears `fileData`.
 */
async function runMigrationPass(db, {
  batchSize = 25,
  maxRetries = 5,
  startAfterId = 0,
  maxBatches = Infinity,
  bucket = blobStorage.getPermanentBucket(),
  storageClient = null
} = {}) {
  await blobStorage.ensureStorageSchema(db);
  const lengthFn = db.isPostgres ? 'OCTET_LENGTH(fileData)' : 'LENGTH(fileData)';

  let cursorId = Number(startAfterId) || 0;
  let batchesProcessed = 0;
  let uploadedCount = 0;
  let failedCount = 0;
  let bytesUploaded = 0;
  const errors = [];

  while (batchesProcessed < maxBatches) {
    const rows = await db.all(`
      SELECT id, filename, mimeType, fileData,
             COALESCE(migration_attempts, 0) AS migration_attempts
      FROM file_blobs
      WHERE id > ?
        AND COALESCE(migration_status, 'pending') IN ('pending', 'failed')
        AND COALESCE(migration_attempts, 0) < ?
        AND ${lengthFn} > 0
      ORDER BY id ASC
      LIMIT ?
    `, cursorId, Number(maxRetries) || 5, Number(batchSize) || 25);

    if (!rows || rows.length === 0) break;
    batchesProcessed += 1;

    for (const row of rows) {
      const rowId = Number(row.id);
      cursorId = rowId;
      const filename = path.basename(String(row.filename || ''));
      const rawData = row.fileData || row.filedata;
      const buf = Buffer.isBuffer(rawData) ? rawData : Buffer.from(rawData || '');
      const mimeType = row.mimeType || row.mimetype || 'application/octet-stream';
      const storageKey = blobStorage.buildBlobKey(filename);
      const sha256 = blobStorage.computeSha256(buf);
      const now = new Date().toISOString();

      try {
        await blobStorage.uploadObject({
          bucket,
          key: storageKey,
          buffer: buf,
          contentType: mimeType,
          upsert: true,
          storageClient
        });

        await db.run(`
          UPDATE file_blobs
          SET storage_provider = 'dual',
              storage_bucket = ?,
              storage_key = ?,
              sha256 = ?,
              migration_status = 'uploaded',
              migration_attempts = COALESCE(migration_attempts, 0) + 1,
              migration_error = NULL,
              migrated_at = ?
          WHERE id = ?
        `, bucket, storageKey, sha256, now, rowId);

        uploadedCount += 1;
        bytesUploaded += buf.length;
      } catch (err) {
        failedCount += 1;
        const msg = String(err?.message || err).slice(0, 500);
        errors.push({ id: rowId, filename, error: msg });
        await db.run(`
          UPDATE file_blobs
          SET migration_status = 'failed',
              migration_attempts = COALESCE(migration_attempts, 0) + 1,
              migration_error = ?
          WHERE id = ?
        `, msg, rowId);
      }
    }
  }

  return {
    mode: 'migrate',
    bucket,
    batchesProcessed,
    lastCursorId: cursorId,
    uploadedCount,
    failedCount,
    bytesUploaded,
    errors,
    legacyDataPreserved: true
  };
}

/**
 * Independent SHA-256 + byte-length verification pass.
 * Downloads each `uploaded` object from Supabase Storage, verifies exact byte length and SHA-256
 * against Neon's `fileData` and `sha256`, and marks `migration_status='verified'`, `storage_provider='supabase'`.
 * NEVER clears `fileData`.
 */
async function runVerificationPass(db, {
  batchSize = 25,
  startAfterId = 0,
  maxBatches = Infinity,
  storageClient = null
} = {}) {
  await blobStorage.ensureStorageSchema(db);

  let cursorId = Number(startAfterId) || 0;
  let batchesProcessed = 0;
  let verifiedCount = 0;
  let mismatchCount = 0;
  const failures = [];

  while (batchesProcessed < maxBatches) {
    const rows = await db.all(`
      SELECT id, filename, fileData, storage_bucket, storage_key, sha256
      FROM file_blobs
      WHERE id > ?
        AND migration_status = 'uploaded'
        AND storage_key IS NOT NULL
      ORDER BY id ASC
      LIMIT ?
    `, cursorId, Number(batchSize) || 25);

    if (!rows || rows.length === 0) break;
    batchesProcessed += 1;

    for (const row of rows) {
      const rowId = Number(row.id);
      cursorId = rowId;
      const bucket = row.storage_bucket || row.storageBucket || blobStorage.getPermanentBucket();
      const key = row.storage_key || row.storageKey;
      const rawLegacy = row.fileData || row.filedata;
      const legacyBuf = Buffer.isBuffer(rawLegacy) ? rawLegacy : Buffer.from(rawLegacy || '');
      const expectedSha = row.sha256 || blobStorage.computeSha256(legacyBuf);

      try {
        const downloaded = await blobStorage.downloadObject({ bucket, key, storageClient });
        if (!downloaded || !downloaded.buffer) {
          throw new Error(`Object missing in Supabase Storage (${bucket}/${key})`);
        }
        const actualSha = blobStorage.computeSha256(downloaded.buffer);
        if (downloaded.buffer.length !== legacyBuf.length || actualSha !== expectedSha) {
          throw new Error(`Checksum/size mismatch: expected ${expectedSha} (${legacyBuf.length}B), got ${actualSha} (${downloaded.buffer.length}B)`);
        }

        const now = new Date().toISOString();
        await db.run(`
          UPDATE file_blobs
          SET storage_provider = 'supabase',
              sha256 = ?,
              migration_status = 'verified',
              migration_error = NULL,
              verified_at = ?
          WHERE id = ?
        `, expectedSha, now, rowId);

        verifiedCount += 1;
      } catch (err) {
        mismatchCount += 1;
        const msg = String(err?.message || err).slice(0, 500);
        failures.push({ id: rowId, filename: row.filename, error: msg });
        await db.run(`
          UPDATE file_blobs
          SET migration_status = 'failed',
              migration_error = ?
          WHERE id = ?
        `, msg, rowId);
      }
    }
  }

  return {
    mode: 'verify',
    batchesProcessed,
    lastCursorId: cursorId,
    verifiedCount,
    mismatchCount,
    failures,
    legacyDataPreserved: true
  };
}

function parseCliArgs(argv) {
  const args = {
    dryRun: false,
    migrate: false,
    verifyOnly: false,
    status: false,
    batchSize: 25,
    maxRetries: 5,
    startAfterId: 0
  };
  for (const a of argv) {
    if (a === '--dry-run') args.dryRun = true;
    else if (a === '--migrate') args.migrate = true;
    else if (a === '--verify-only') args.verifyOnly = true;
    else if (a === '--status') args.status = true;
    else if (a.startsWith('--batch-size=')) args.batchSize = Math.max(1, parseInt(a.split('=')[1], 10) || 25);
    else if (a.startsWith('--max-retries=')) args.maxRetries = Math.max(1, parseInt(a.split('=')[1], 10) || 5);
    else if (a.startsWith('--start-after-id=')) args.startAfterId = Math.max(0, parseInt(a.split('=')[1], 10) || 0);
  }
  if (!args.migrate && !args.verifyOnly && !args.status) {
    args.dryRun = true;
  }
  return args;
}

if (require.main === module) {
  (async () => {
    const db = require('../db');
    await db.initSchema();
    const args = parseCliArgs(process.argv.slice(2));
    let output;
    if (args.status) {
      output = await getMigrationReport(db);
    } else if (args.dryRun) {
      output = await runMigrationDryRun(db, args);
    } else if (args.verifyOnly) {
      output = await runVerificationPass(db, args);
    } else if (args.migrate) {
      output = await runMigrationPass(db, args);
    }
    console.log(JSON.stringify(output, null, 2));
    await db.close();
  })().catch((err) => {
    console.error('[Migration Script Error]:', err);
    process.exit(1);
  });
}

module.exports = {
  getMigrationReport,
  runMigrationDryRun,
  runMigrationPass,
  runVerificationPass,
  parseCliArgs
};
