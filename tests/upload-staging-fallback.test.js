'use strict';

const os = require('os');
const path = require('path');
const fs = require('fs');
const vm = require('vm');
const http = require('http');

const testDbPath = path.join(os.tmpdir(), `upload_staging_fallback_${Date.now()}_${Math.random().toString(36).slice(2)}.db`);
process.env.NODE_ENV = 'test';
process.env.DB_PATH = testDbPath;
process.env.TEACHER_ONBOARDING_ENABLED = 'false';

const test = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');

const ROOT = path.resolve(__dirname, '..');

test('blobStorage auto-creates missing private staging/permanent bucket and retries', async (t) => {
  const blobStorage = require('../lib/blob-storage');
  const buckets = new Set();
  const createdCalls = [];

  const mockClient = {
    storage: {
      async createBucket(name, opts) {
        createdCalls.push({ name, opts });
        buckets.add(name);
        return { data: { name }, error: null };
      },
      from(bucket) {
        return {
          async createSignedUploadUrl(key) {
            if (!buckets.has(bucket)) {
              return { data: null, error: { statusCode: '404', message: 'The related resource does not exist' } };
            }
            return {
              data: { signedUrl: `https://example.supabase.co/storage/v1/upload/sign/${bucket}/${key}?token=tok123`, token: 'tok123', path: key },
              error: null
            };
          },
          async upload(key, buffer) {
            if (!buckets.has(bucket)) {
              return { data: null, error: { statusCode: '404', message: 'Bucket not found' } };
            }
            return { data: { path: key, size: buffer.length }, error: null };
          }
        };
      }
    }
  };

  blobStorage.setStorageClientForTests(mockClient);
  t.after(() => blobStorage.setStorageClientForTests(null));

  const signed = await blobStorage.createSignedUploadUrl({
    bucket: 'library_uploads_staging',
    key: 'staging/user1/file.pdf'
  });
  assert.equal(signed.bucket, 'library_uploads_staging');
  assert.equal(signed.token, 'tok123');
  assert.equal(createdCalls.length, 1);
  assert.deepEqual(createdCalls[0], { name: 'library_uploads_staging', opts: { public: false } });

  const uploaded = await blobStorage.uploadObject({
    bucket: 'semester_library_blobs',
    key: 'blobs/file.pdf',
    buffer: Buffer.from('%PDF-1.4\n'),
    contentType: 'application/pdf'
  });
  assert.equal(uploaded.bucket, 'semester_library_blobs');
  assert.equal(createdCalls.length, 2);
  assert.deepEqual(createdCalls[1], { name: 'semester_library_blobs', opts: { public: false } });
});

test('/api/files/authorize-upload signals fallbackToStandardUpload on 503 and clients handle fallback cleanly', async (t) => {
  const blobStorage = require('../lib/blob-storage');
  const app = require('../server');
  const db = require('../db');
  const { ensureTeacherSchema, seedCanonicalSubjects } = require('../lib/teacher-service');
  const { ensureSyllabusProgressSchema } = require('../lib/syllabus-progress');

  await db.initSchema();
  await ensureTeacherSchema({ exec: db.exec, isPostgres: db.isPostgres });
  await seedCanonicalSubjects(db);
  await ensureSyllabusProgressSchema({ exec: db.exec, isPostgres: db.isPostgres });

  const failingStorage = {
    storage: {
      async createBucket() {
        return { data: null, error: { statusCode: '500', message: 'storage offline' } };
      },
      from() {
        return {
          async createSignedUploadUrl() {
            return { data: null, error: { statusCode: '500', message: 'storage offline' } };
          }
        };
      }
    }
  };
  blobStorage.setStorageClientForTests(failingStorage);

  let server;
  let baseUrl;
  await new Promise((resolve) => {
    server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      baseUrl = `http://127.0.0.1:${server.address().port}`;
      resolve();
    });
  });

  t.after(async () => {
    blobStorage.setStorageClientForTests(null);
    if (server) await new Promise((resolve) => server.close(resolve));
    await db.close();
    try { fs.unlinkSync(testDbPath); } catch (_) {}
  });

  const teacherPass = 'TeachFallback_123!';
  await db.run(
    `INSERT INTO students (studentId, name, email, role, passwordHash, semester, department, account_status) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    'fb_teacher_1', 'Fallback Teacher', 'fb_t@gandaki.edu.np', 'teacher', bcrypt.hashSync(teacherPass, 10), null, 'BIT', 'active'
  );
  await db.run(
    `INSERT INTO teachers (id, user_id, designation, status) VALUES (?, ?, ?, ?)`,
    'T_FB_1', 'fb_teacher_1', 'Lecturer', 'active'
  );
  await db.run(`INSERT INTO teacher_subjects (id, teacher_id, subject_id) VALUES (?, ?, ?)`, 'ts_fb_1', 'T_FB_1', 'BCT111');

  const loginRes = await fetch(`${baseUrl}/api/mobile/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ studentId: 'fb_teacher_1', password: teacherPass })
  });
  const { token } = await loginRes.json();

  const authRes = await fetch(`${baseUrl}/api/files/authorize-upload`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({
      filename: 'chapter1.pdf',
      size: 1024,
      mimeType: 'application/pdf',
      subject: 'Physics',
      semester: '+2'
    })
  });
  assert.equal(authRes.status, 503);
  const authBody = await authRes.json();
  assert.equal(authBody.fallbackToStandardUpload, true);

  // Verify library.html and files.html both compile cleanly and implement fallback on 503
  for (const rel of ['public/library.html', 'public/files.html']) {
    const html = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    const scriptRegex = /<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi;
    let match;
    while ((match = scriptRegex.exec(html)) !== null) {
      assert.doesNotThrow(() => new vm.Script(match[1], { filename: rel }));
    }
    assert.match(html, /authRes\.status === 503 \|\| authErr\.fallbackToStandardUpload/);
    assert.match(html, /uploadToSignedUrl\(authData\.stagingKey, authData\.signedUploadToken/);
    assert.match(html, /\/api\/files\/upload/);
  }
});

test('ensureStorageSchema upgrades legacy Postgres files/file_blobs tables (missing columns + varchar(100)) cleanly', async () => {
  const { PGlite } = require('@electric-sql/pglite');
  const blobStorage = require('../lib/blob-storage');
  const pglite = new PGlite();

  try {
    await pglite.exec(`
      CREATE TABLE file_blobs (
        id SERIAL PRIMARY KEY,
        filename VARCHAR(255) NOT NULL UNIQUE,
        mimeType VARCHAR(100),
        fileData BYTEA NOT NULL,
        createdAt TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      CREATE TABLE files (
        id SERIAL PRIMARY KEY,
        storedName VARCHAR(255) NOT NULL,
        originalName VARCHAR(255) NOT NULL,
        title VARCHAR(255),
        semester VARCHAR(50),
        subject VARCHAR(100),
        chapter VARCHAR(100),
        uploadedBy VARCHAR(50) NOT NULL,
        sizeBytes BIGINT NOT NULL,
        uploadedAt TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
        previewName VARCHAR(255),
        cohort_id TEXT,
        semester_no INTEGER,
        audience_scope TEXT NOT NULL DEFAULT 'all_students'
      );
    `);

    const pgAdapter = {
      isPostgres: true,
      async exec(sql) { return pglite.exec(sql); },
      async all(sql, ...params) {
        let idx = 0;
        const r = await pglite.query(sql.replace(/\?/g, () => `$${++idx}`), params);
        return r.rows;
      },
      async get(sql, ...params) {
        let idx = 0;
        const r = await pglite.query(sql.replace(/\?/g, () => `$${++idx}`), params);
        return r.rows[0] || null;
      },
      async run(sql, ...params) {
        let idx = 0;
        const r = await pglite.query(sql.replace(/\?/g, () => `$${++idx}`), params);
        return { lastInsertRowid: r.rows?.[0]?.id ?? null, changes: r.rowCount || 0 };
      }
    };

    await blobStorage.ensureStorageSchema(pgAdapter);

    const longChapter = 'Unit 1: ' + 'Long Chapter Name '.repeat(8); // >140 chars
    const storedName = 'legacy_pg_test_' + Date.now() + '.pdf';
    const saveRes = await blobStorage.saveBlob(pgAdapter, storedName, Buffer.from('%PDF-1.4\n'), 'application/pdf', {
      originalSize: 9,
      storedSize: 9,
      compressionMethod: 'none'
    });
    assert.equal(saveRes.ok, true);

    const insRes = await pgAdapter.run(`
      INSERT INTO files (storedName, originalName, title, semester, subject, chapter, uploadedBy, sizeBytes, uploadedAt, previewName, cohort_id, semester_no, audience_scope, original_size, stored_size, compression_method, mime_type)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      RETURNING id
    `, storedName, 'chapter1web.pdf', 'chapter1web', 'Semester III', 'Web Technology II', longChapter, '12345678', 9, new Date().toISOString(), null, null, 3, 'all_students', 9, 9, 'none', 'application/pdf');
    assert.ok(insRes.lastInsertRowid > 0);
  } finally {
    await pglite.close();
  }
});
