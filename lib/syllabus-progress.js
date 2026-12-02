'use strict';

const MAX_KEY_LENGTH = 200;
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
  return String(topicText || '').trim().slice(0, MAX_TEXT_LENGTH);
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

module.exports = {
  ensureSyllabusProgressSchema,
  getUserSyllabusProgress,
  saveUserSyllabusProgressUpdates
};
