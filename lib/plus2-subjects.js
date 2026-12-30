'use strict';

const PLUS2_SEMESTER_LABEL = '+2';

const PLUS2_SUBJECT_DEFS = [
  { code: 'PHY12', name: 'Physics', aliases: ['physics', 'phy12'] },
  { code: 'CHM12', name: 'Chemistry', aliases: ['chemistry', 'chm12'] },
  { code: 'MAT12', name: 'Mathematics', aliases: ['mathematics', 'math', 'maths', 'mat12'] }
];

function normalizePlus2Semester(semesterInput) {
  const clean = String(semesterInput || '').trim().toLowerCase().replace(/\s+/g, '');
  if (clean === '+2' || clean === 'plus2' || clean === 'class12' || clean === 'grade12' || clean === 'xii') {
    return PLUS2_SEMESTER_LABEL;
  }
  return null;
}

function findPlus2SubjectDef(subjectInput) {
  const clean = String(subjectInput || '').trim().toLowerCase().replace(/\s+/g, ' ');
  if (!clean) return null;
  return PLUS2_SUBJECT_DEFS.find(def => def.aliases.includes(clean) || def.name.toLowerCase() === clean || def.code.toLowerCase() === clean) || null;
}

function isPlus2Subject(subjectInput, semesterInput = null) {
  const def = findPlus2SubjectDef(subjectInput);
  if (def) return true;
  if (semesterInput && normalizePlus2Semester(semesterInput) === PLUS2_SEMESTER_LABEL) {
    return true;
  }
  return false;
}

function normalizePlus2SubjectName(subjectInput) {
  const def = findPlus2SubjectDef(subjectInput);
  return def ? def.name : String(subjectInput || '').trim();
}

function isPublicPlus2File(fileRecord) {
  if (!fileRecord) return false;
  const isPlus2Sem = normalizePlus2Semester(fileRecord.semester) === PLUS2_SEMESTER_LABEL;
  const audience = fileRecord.audience_scope || fileRecord.audienceScope || '';
  const cohortId = fileRecord.cohort_id || fileRecord.cohortId || null;
  const semNo = fileRecord.semester_no !== undefined
    ? fileRecord.semester_no
    : (fileRecord.semesterNo !== undefined ? fileRecord.semesterNo : null);
  return isPlus2Sem && audience === 'all_students' && !cohortId && (semNo === null || semNo === undefined);
}

module.exports = {
  PLUS2_SEMESTER_LABEL,
  PLUS2_SUBJECT_DEFS,
  normalizePlus2Semester,
  findPlus2SubjectDef,
  isPlus2Subject,
  normalizePlus2SubjectName,
  isPublicPlus2File
};
