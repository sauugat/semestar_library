'use strict';

const crypto = require('crypto');

const MAX_KEY_LENGTH = 200;
const MAX_SLUG_LENGTH = 64;
const MAX_TEXT_LENGTH = 500;
const MAX_BATCH_UPDATES = 250;

function createHttpError(status, message) {
  const err = new Error(message);
  err.status = status;
  return err;
}

function normalizeUserId(userId) {
  const clean = String(userId || '').trim();
  if (!clean) {
    throw createHttpError(401, 'Authentication required.');
  }
  return clean;
}

function normalizeSubjectKey(subjectKey) {
  const clean = String(subjectKey || '').trim();
  if (!clean || clean.length > MAX_KEY_LENGTH) {
    throw createHttpError(400, 'Valid subjectKey is required.');
  }
  return clean;
}

function normalizeTopicKey(topicKey) {
  const clean = String(topicKey || '').trim();
  if (!clean || clean.length > MAX_KEY_LENGTH) {
    throw createHttpError(400, 'Valid topicKey is required.');
  }
  return clean;
}

function normalizeUnitNumber(unitNumber) {
  const parsed = Number.parseInt(unitNumber, 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
}

function normalizeTopicText(topicText) {
  return String(topicText || '').replace(/\r?\n/g, ' ').trim().slice(0, MAX_TEXT_LENGTH);
}

function normalizeSectionSlug(sectionSlug) {
  return String(sectionSlug || '').trim().toLowerCase().replace(/[^a-z0-9_-]+/g, '-').slice(0, MAX_SLUG_LENGTH);
}

function normalizeCustomTopicKey(rawKey) {
  const clean = String(rawKey || '').trim();
  if (clean && /^custom:[a-zA-Z0-9_-]{4,80}$/.test(clean) && clean.length <= MAX_KEY_LENGTH) {
    return clean;
  }
  return `custom:${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
}

async function ensureSyllabusProgressSchema({ exec, isPostgres }) {
  const idCol = isPostgres ? 'SERIAL PRIMARY KEY' : 'INTEGER PRIMARY KEY AUTOINCREMENT';
  const tsCol = isPostgres ? 'TIMESTAMPTZ' : 'TEXT';

  await exec(`
    CREATE TABLE IF NOT EXISTS syllabus_topic_progress (
      id ${idCol},
      user_id TEXT NOT NULL REFERENCES students(studentId) ON DELETE CASCADE,
      subject_key TEXT NOT NULL,
      unit_number INTEGER NOT NULL DEFAULT 0,
      topic_key TEXT NOT NULL,
      topic_text TEXT NOT NULL DEFAULT '',
      is_completed INTEGER NOT NULL DEFAULT 1,
      updated_at ${tsCol} NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(user_id, subject_key, topic_key)
    );
    CREATE INDEX IF NOT EXISTS idx_syllabus_progress_user_subject
      ON syllabus_topic_progress (user_id, subject_key);

    CREATE TABLE IF NOT EXISTS syllabus_user_topics (
      id ${idCol},
      user_id TEXT NOT NULL REFERENCES students(studentId) ON DELETE CASCADE,
      subject_key TEXT NOT NULL,
      unit_number INTEGER NOT NULL DEFAULT 0,
      section_slug TEXT NOT NULL DEFAULT '',
      topic_key TEXT NOT NULL,
      topic_text TEXT NOT NULL,
      is_custom INTEGER NOT NULL DEFAULT 0,
      sort_order INTEGER NOT NULL DEFAULT 0,
      updated_at ${tsCol} NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(user_id, subject_key, topic_key)
    );
    CREATE INDEX IF NOT EXISTS idx_syllabus_user_topics_lookup
      ON syllabus_user_topics (user_id, subject_key, unit_number, sort_order, id);
  `);
}

async function getUserSyllabusProgress(db, userId, subjectKey = null) {
  const cleanUserId = normalizeUserId(userId);
  if (subjectKey !== null && subjectKey !== undefined && String(subjectKey).trim() !== '') {
    const cleanSubjectKey = normalizeSubjectKey(subjectKey);
    const rows = await db.all(
      'SELECT topic_key FROM syllabus_topic_progress WHERE user_id = ? AND subject_key = ? AND is_completed = 1 ORDER BY unit_number ASC, id ASC',
      cleanUserId,
      cleanSubjectKey
    );
    return {
      subjectKey: cleanSubjectKey,
      completedTopics: (rows || []).map(r => r.topic_key)
    };
  }

  const rows = await db.all(
    'SELECT subject_key, topic_key FROM syllabus_topic_progress WHERE user_id = ? AND is_completed = 1 ORDER BY subject_key ASC, unit_number ASC, id ASC',
    cleanUserId
  );
  const progressBySubject = {};
  for (const row of (rows || [])) {
    if (!progressBySubject[row.subject_key]) {
      progressBySubject[row.subject_key] = [];
    }
    progressBySubject[row.subject_key].push(row.topic_key);
  }
  return { progressBySubject };
}

async function saveUserSyllabusProgressUpdates(db, userId, subjectKey, rawUpdates) {
  const cleanUserId = normalizeUserId(userId);
  const cleanSubjectKey = normalizeSubjectKey(subjectKey);

  if (!Array.isArray(rawUpdates) || rawUpdates.length === 0) {
    throw createHttpError(400, 'At least one topic update is required.');
  }
  if (rawUpdates.length > MAX_BATCH_UPDATES) {
    throw createHttpError(400, `Too many topic updates (max ${MAX_BATCH_UPDATES}).`);
  }

  const deduped = new Map();
  for (const item of rawUpdates) {
    if (!item || typeof item !== 'object') {
      throw createHttpError(400, 'Invalid topic update entry.');
    }
    const topicKey = normalizeTopicKey(item.topicKey);
    deduped.set(topicKey, {
      topicKey,
      unitNumber: normalizeUnitNumber(item.unitNumber),
      topicText: normalizeTopicText(item.topicText),
      completed: Boolean(item.completed)
    });
  }

  const nowIso = new Date().toISOString();
  const applyInTx = async (tx) => {
    for (const u of deduped.values()) {
      if (u.completed) {
        await tx.run(
          `INSERT INTO syllabus_topic_progress (user_id, subject_key, unit_number, topic_key, topic_text, is_completed, updated_at)
           VALUES (?, ?, ?, ?, ?, 1, ?)
           ON CONFLICT (user_id, subject_key, topic_key)
           DO UPDATE SET
             unit_number = EXCLUDED.unit_number,
             topic_text = EXCLUDED.topic_text,
             is_completed = 1,
             updated_at = EXCLUDED.updated_at`,
          cleanUserId,
          cleanSubjectKey,
          u.unitNumber,
          u.topicKey,
          u.topicText,
          nowIso
        );
      } else {
        await tx.run(
          'DELETE FROM syllabus_topic_progress WHERE user_id = ? AND subject_key = ? AND topic_key = ?',
          cleanUserId,
          cleanSubjectKey,
          u.topicKey
        );
      }
    }

    const rows = await tx.all(
      'SELECT topic_key FROM syllabus_topic_progress WHERE user_id = ? AND subject_key = ? AND is_completed = 1 ORDER BY unit_number ASC, id ASC',
      cleanUserId,
      cleanSubjectKey
    );
    return (rows || []).map(r => r.topic_key);
  };

  const completedTopics = typeof db.withTransaction === 'function'
    ? await db.withTransaction(applyInTx)
    : await applyInTx(db);

  return {
    success: true,
    subjectKey: cleanSubjectKey,
    completedTopics
  };
}

function formatSubjectTopicsFromRows(rows) {
  const topicOverrides = {};
  const customTopics = [];
  for (const r of (rows || [])) {
    if (Number(r.is_custom) === 1 || String(r.topic_key || '').startsWith('custom:')) {
      customTopics.push({
        topicKey: r.topic_key,
        unitNumber: Number(r.unit_number) || 0,
        sectionSlug: r.section_slug || '',
        topicText: r.topic_text,
        isCustom: true,
        sortOrder: Number(r.sort_order) || 0
      });
    } else {
      topicOverrides[r.topic_key] = r.topic_text;
    }
  }
  return { topicOverrides, customTopics };
}

async function fetchSubjectTopicsSnapshot(db, userId, subjectKey) {
  const rows = await db.all(
    `SELECT unit_number, section_slug, topic_key, topic_text, is_custom, sort_order
     FROM syllabus_user_topics
     WHERE user_id = ? AND subject_key = ?
     ORDER BY unit_number ASC, sort_order ASC, id ASC`,
    userId,
    subjectKey
  );
  return formatSubjectTopicsFromRows(rows);
}

async function getUserSyllabusTopics(db, userId, subjectKey = null) {
  const cleanUserId = normalizeUserId(userId);
  if (subjectKey !== null && subjectKey !== undefined && String(subjectKey).trim() !== '') {
    const cleanSubjectKey = normalizeSubjectKey(subjectKey);
    const snapshot = await fetchSubjectTopicsSnapshot(db, cleanUserId, cleanSubjectKey);
    return {
      subjectKey: cleanSubjectKey,
      ...snapshot
    };
  }

  const rows = await db.all(
    `SELECT subject_key, unit_number, section_slug, topic_key, topic_text, is_custom, sort_order
     FROM syllabus_user_topics
     WHERE user_id = ?
     ORDER BY subject_key ASC, unit_number ASC, sort_order ASC, id ASC`,
    cleanUserId
  );
  const grouped = new Map();
  for (const r of (rows || [])) {
    if (!grouped.has(r.subject_key)) grouped.set(r.subject_key, []);
    grouped.get(r.subject_key).push(r);
  }
  const topicsBySubject = {};
  for (const [sk, list] of grouped.entries()) {
    topicsBySubject[sk] = formatSubjectTopicsFromRows(list);
  }
  return { topicsBySubject };
}

async function saveUserSyllabusTopic(db, userId, payload) {
  const cleanUserId = normalizeUserId(userId);
  if (!payload || typeof payload !== 'object') {
    throw createHttpError(400, 'Invalid topic payload.');
  }
  const cleanSubjectKey = normalizeSubjectKey(payload.subjectKey);
  const cleanText = normalizeTopicText(payload.topicText);
  if (!cleanText) {
    throw createHttpError(400, 'Topic text is required.');
  }
  const unitNumber = normalizeUnitNumber(payload.unitNumber);
  const sectionSlug = normalizeSectionSlug(payload.sectionSlug);
  const isCustom = Boolean(payload.isCustom) || String(payload.topicKey || '').trim().startsWith('custom:');
  const cleanTopicKey = isCustom
    ? normalizeCustomTopicKey(payload.topicKey)
    : normalizeTopicKey(payload.topicKey);
  const nowIso = new Date().toISOString();

  const applyInTx = async (tx) => {
    let sortOrder = Number.parseInt(payload.sortOrder, 10);
    if (isCustom) {
      const existing = await tx.get(
        `SELECT sort_order FROM syllabus_user_topics WHERE user_id = ? AND subject_key = ? AND topic_key = ?`,
        cleanUserId,
        cleanSubjectKey,
        cleanTopicKey
      );
      if (existing && Number.isFinite(Number(existing.sort_order))) {
        sortOrder = Number(existing.sort_order);
      } else if (!Number.isFinite(sortOrder) || sortOrder < 0) {
        const maxRow = await tx.get(
          `SELECT COALESCE(MAX(sort_order), 0) AS max_sort
           FROM syllabus_user_topics
           WHERE user_id = ? AND subject_key = ? AND unit_number = ? AND section_slug = ? AND is_custom = 1`,
          cleanUserId,
          cleanSubjectKey,
          unitNumber,
          sectionSlug
        );
        sortOrder = (Number(maxRow?.max_sort) || 0) + 1;
      }
    } else {
      sortOrder = Number.isFinite(sortOrder) && sortOrder >= 0 ? sortOrder : 0;
    }

    await tx.run(
      `INSERT INTO syllabus_user_topics (user_id, subject_key, unit_number, section_slug, topic_key, topic_text, is_custom, sort_order, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (user_id, subject_key, topic_key)
       DO UPDATE SET
         unit_number = EXCLUDED.unit_number,
         section_slug = EXCLUDED.section_slug,
         topic_text = EXCLUDED.topic_text,
         is_custom = EXCLUDED.is_custom,
         sort_order = EXCLUDED.sort_order,
         updated_at = EXCLUDED.updated_at`,
      cleanUserId,
      cleanSubjectKey,
      unitNumber,
      sectionSlug,
      cleanTopicKey,
      cleanText,
      isCustom ? 1 : 0,
      sortOrder,
      nowIso
    );

    await tx.run(
      `UPDATE syllabus_topic_progress
       SET topic_text = ?, updated_at = ?
       WHERE user_id = ? AND subject_key = ? AND topic_key = ?`,
      cleanText,
      nowIso,
      cleanUserId,
      cleanSubjectKey,
      cleanTopicKey
    );

    const snapshot = await fetchSubjectTopicsSnapshot(tx, cleanUserId, cleanSubjectKey);
    return {
      topic: {
        topicKey: cleanTopicKey,
        unitNumber,
        sectionSlug,
        topicText: cleanText,
        isCustom,
        sortOrder
      },
      ...snapshot
    };
  };

  const result = typeof db.withTransaction === 'function'
    ? await db.withTransaction(applyInTx)
    : await applyInTx(db);

  return {
    success: true,
    subjectKey: cleanSubjectKey,
    ...result
  };
}

async function deleteUserSyllabusTopic(db, userId, subjectKey, topicKey) {
  const cleanUserId = normalizeUserId(userId);
  const cleanSubjectKey = normalizeSubjectKey(subjectKey);
  const cleanTopicKey = normalizeTopicKey(topicKey);

  const applyInTx = async (tx) => {
    await tx.run(
      `DELETE FROM syllabus_user_topics WHERE user_id = ? AND subject_key = ? AND topic_key = ?`,
      cleanUserId,
      cleanSubjectKey,
      cleanTopicKey
    );
    if (cleanTopicKey.startsWith('custom:')) {
      await tx.run(
        `DELETE FROM syllabus_topic_progress WHERE user_id = ? AND subject_key = ? AND topic_key = ?`,
        cleanUserId,
        cleanSubjectKey,
        cleanTopicKey
      );
    }
    const snapshot = await fetchSubjectTopicsSnapshot(tx, cleanUserId, cleanSubjectKey);
    const progRows = await tx.all(
      `SELECT topic_key FROM syllabus_topic_progress WHERE user_id = ? AND subject_key = ? AND is_completed = 1 ORDER BY unit_number ASC, id ASC`,
      cleanUserId,
      cleanSubjectKey
    );
    return {
      ...snapshot,
      completedTopics: (progRows || []).map(r => r.topic_key)
    };
  };

  const result = typeof db.withTransaction === 'function'
    ? await db.withTransaction(applyInTx)
    : await applyInTx(db);

  return {
    success: true,
    subjectKey: cleanSubjectKey,
    deletedTopicKey: cleanTopicKey,
    ...result
  };
}

module.exports = {
  ensureSyllabusProgressSchema,
  getUserSyllabusProgress,
  saveUserSyllabusProgressUpdates,
  getUserSyllabusTopics,
  saveUserSyllabusTopic,
  deleteUserSyllabusTopic
};
