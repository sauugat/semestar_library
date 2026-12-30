'use strict';

const os = require('os');
const path = require('path');
const fs = require('fs');
const http = require('http');

const testDbPath = path.join(os.tmpdir(), `plus2_library_test_${Date.now()}_${Math.random().toString(36).slice(2)}.db`);
process.env.NODE_ENV = 'test';
process.env.DB_PATH = testDbPath;
process.env.TEACHER_ONBOARDING_ENABLED = 'false';

const test = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');

const ROOT = path.resolve(__dirname, '..');

test('plus2-syllabus-data.json has exact Physics (25), Chemistry (21), and Math (6 units / 19 chapters) entries', () => {
  const data = JSON.parse(fs.readFileSync(path.join(ROOT, 'public/plus2-syllabus-data.json'), 'utf8'));
  const SyllabusHelper = require('../public/syllabus-helper.js');

  assert.equal(SyllabusHelper.normalizeSemester('+2'), '+2');
  const courses = SyllabusHelper.getAllCourses(data);
  assert.equal(courses.length, 3);

  const physics = courses.find(c => c.title === 'Physics');
  const chemistry = courses.find(c => c.title === 'Chemistry');
  const math = courses.find(c => c.title === 'Mathematics');
  assert.ok(physics && chemistry && math);

  const phyUnits = SyllabusHelper.parseCourseUnits(physics.contents);
  const chmUnits = SyllabusHelper.parseCourseUnits(chemistry.contents);
  assert.equal(phyUnits.length, 25);
  assert.equal(phyUnits[0].title, 'Rotational Dynamics');
  assert.equal(phyUnits[2].title, 'Fluid Statics');
  assert.equal(phyUnits[6].title, 'Mechanical Waves');
  assert.equal(phyUnits[7].title, 'Wave in Pipes and Strings');
  assert.equal(phyUnits[8].title, 'Acoustic Phenomena');
  assert.equal(phyUnits[10].title, 'Interference');
  assert.equal(phyUnits[12].title, 'Polarization');
  assert.equal(phyUnits[14].title, 'Thermoelectric Effects');
  assert.equal(phyUnits[15].title, 'Magnetic Field');
  assert.equal(phyUnits[18].title, 'Alternating Currents');
  assert.equal(phyUnits[24].title, 'Recent Trends in Physics');

  const phyAppUnits = data.appData.semesters[0].courses[0].units;
  assert.equal(phyAppUnits.length, 25);
  assert.equal(phyAppUnits[0].hours, '7 Hours');
  assert.equal(phyAppUnits[0].topics.length, 7);
  assert.equal(phyAppUnits[2].hours, '9 Hours');
  assert.equal(phyAppUnits[2].topics.length, 8);
  assert.match(phyAppUnits[24].topics[2], /Gorkha Earthquake 2015/);
  assert.match(phyAppUnits[24].topics[3], /25\.2 Gravitational Wave/);

  assert.equal(chmUnits.length, 21);
  assert.equal(chmUnits[0].title, 'Volumetric Analysis');
  assert.equal(chmUnits[1].title, 'Ionic Equilibrium: Introduction to Acids and Bases');
  assert.equal(chmUnits[3].title, 'Thermodynamics');
  assert.equal(chmUnits[6].title, 'Studies of Heavy Metals');
  assert.equal(chmUnits[10].title, 'Phenols');
  assert.equal(chmUnits[13].title, 'Carboxylic Acid and its Derivatives');
  assert.equal(chmUnits[14].title, 'Nitro Compounds');
  assert.equal(chmUnits[17].title, 'Chemistry in the Service of Mankind');
  assert.equal(chmUnits[20].title, 'Nuclear Chemistry and Applications of Radioactivity');

  const chmAppCourse = data.appData.semesters[0].courses[1];
  assert.equal(chmAppCourse.units.length, 21);
  assert.equal(chmAppCourse.units[0].hours, '8 TH');
  assert.equal(chmAppCourse.units[0].topics.length, 7);
  assert.equal(chmAppCourse.units[1].hours, '10 TH');
  assert.equal(chmAppCourse.units[1].topics.length, 20);
  assert.equal(chmAppCourse.units[12].hours, '10 TH');
  assert.equal(chmAppCourse.units[12].topics.length, 23);
  assert.equal(chmAppCourse.units[20].hours, '2 TH');
  assert.equal(chmAppCourse.units[20].topics.length, 9);

  assert.equal(math.drawerChapters.length, 19);
  assert.equal(math.drawerChapters[0].title, 'Permutation & Combination');
  assert.equal(math.drawerChapters[18].title, "Dynamics: Newton's Laws of Motion and Projectile");
  assert.equal(data.appData.semesters[0].courses[2].units.length, 6);
});

test('+2 routes, upload permissions, and BIT vs +2 note isolation work end-to-end', async (t) => {
  const app = require('../server');
  const db = require('../db');
  const { ensureTeacherSchema, seedCanonicalSubjects } = require('../lib/teacher-service');
  const { ensureSyllabusProgressSchema } = require('../lib/syllabus-progress');

  await db.initSchema();
  await ensureTeacherSchema({ exec: db.exec, isPostgres: db.isPostgres });
  await seedCanonicalSubjects(db);
  await ensureSyllabusProgressSchema({ exec: db.exec, isPostgres: db.isPostgres });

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
    if (server) await new Promise((resolve) => server.close(resolve));
    await db.close();
    try { fs.unlinkSync(testDbPath); } catch (_) {}
  });

  const teacherPass = 'TeachPlus2_123!';
  const studentPass = 'StudPlus2_123!';
  await db.run(
    `INSERT INTO students (studentId, name, email, role, passwordHash, semester, department, account_status) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    'p2_teacher_1', 'Teacher P2', 't_p2@gandaki.edu.np', 'teacher', bcrypt.hashSync(teacherPass, 10), null, 'BIT', 'active'
  );
  await db.run(
    `INSERT INTO teachers (id, user_id, designation, status) VALUES (?, ?, ?, ?)`,
    'T_P2_1', 'p2_teacher_1', 'Lecturer', 'active'
  );
  await db.run(`INSERT INTO teacher_subjects (id, teacher_id, subject_id) VALUES (?, ?, ?)`, 'ts_p2_bct', 'T_P2_1', 'BCT111');

  await db.run(
    `INSERT INTO students (studentId, name, email, role, passwordHash, semester, department, account_status) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    'p2_student_1', 'Student P2', 's_p2@gandaki.edu.np', 'student', bcrypt.hashSync(studentPass, 10), 'Semester 3', 'BIT', 'active'
  );

  const login = async (studentId, password) => {
    const res = await fetch(`${baseUrl}/api/mobile/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ studentId, password })
    });
    assert.equal(res.status, 200);
    return (await res.json()).token;
  };
  const teacherToken = await login('p2_teacher_1', teacherPass);
  const studentToken = await login('p2_student_1', studentPass);

  // Page routes serve 200
  const plus2Res = await fetch(`${baseUrl}/plus2.html`);
  assert.equal(plus2Res.status, 200);
  const plus2CleanRes = await fetch(`${baseUrl}/plus2`);
  assert.equal(plus2CleanRes.status, 200);

  // Insert admin account for +2 upload/management (admin-only)
  await db.run(
    `INSERT INTO students (studentId, name, email, role, passwordHash, semester, department, account_status) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    'p2_admin_1', 'Admin P2', 'a_p2@gandaki.edu.np', 'admin', bcrypt.hashSync(teacherPass, 10), null, 'BIT', 'active'
  );
  const adminToken = await login('p2_admin_1', teacherPass);

  // Teacher is blocked (403) from uploading to +2
  const teacherPhyForm = new FormData();
  teacherPhyForm.append('files', new Blob(['teacher attempt'], { type: 'application/pdf' }), 'teacher_phy.pdf');
  teacherPhyForm.append('semester', '+2');
  teacherPhyForm.append('subject', 'Physics');
  const teacherPhyUp = await fetch(`${baseUrl}/api/files/upload`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${teacherToken}` },
    body: teacherPhyForm
  });
  assert.equal(teacherPhyUp.status, 403);

  // Teacher is also blocked (403) from authorize-upload for +2 (even without subject)
  const teacherAuthUp = await fetch(`${baseUrl}/api/files/authorize-upload`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${teacherToken}` },
    body: JSON.stringify({ filename: 'test.pdf', size: 123, mimeType: 'application/pdf', semester: '+2' })
  });
  assert.equal(teacherAuthUp.status, 403);

  // Admin uploads Physics note in +2
  const formPhy = new FormData();
  formPhy.append('files', new Blob(['fluid mechanics notes'], { type: 'application/pdf' }), 'fluid_mechanics.pdf');
  formPhy.append('title', 'Fluid Statics Ch 3');
  formPhy.append('semester', '+2');
  formPhy.append('subject', 'Physics');
  formPhy.append('chapter', 'Chapter 3: Fluid Statics');
  const upPhy = await fetch(`${baseUrl}/api/files/upload`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${adminToken}` },
    body: formPhy
  });
  assert.equal(upPhy.status, 200);
  const upPhyData = await upPhy.json();
  assert.equal(upPhyData.files.length, 1);
  assert.equal(upPhyData.files[0].audienceScope, 'all_students');
  assert.equal(upPhyData.files[0].semesterNo, null);
  const phyFileId = upPhyData.files[0].id;

  // Student still gets 403 on upload to +2
  const stuForm = new FormData();
  stuForm.append('files', new Blob(['stu notes'], { type: 'application/pdf' }), 'stu.pdf');
  stuForm.append('semester', '+2');
  stuForm.append('subject', 'Physics');
  const stuUp = await fetch(`${baseUrl}/api/files/upload`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${studentToken}` },
    body: stuForm
  });
  assert.equal(stuUp.status, 403);

  // Teacher cannot edit or delete +2 notes uploaded by admin
  assert.equal((await fetch(`${baseUrl}/api/files/${phyFileId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${teacherToken}` },
    body: JSON.stringify({ title: 'Teacher Rename Blocked' })
  })).status, 403);
  assert.equal((await fetch(`${baseUrl}/api/files/${phyFileId}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${teacherToken}` }
  })).status, 403);

  // Also upload a non-+2 BIT file (via admin) to verify unauthenticated callers cannot access BIT notes
  const bitAdminForm = new FormData();
  bitAdminForm.append('files', new Blob(['bit private notes'], { type: 'application/pdf' }), 'bit_secret.pdf');
  bitAdminForm.append('title', 'BIT Secret Note');
  bitAdminForm.append('semester', 'Semester 1');
  bitAdminForm.append('subject', 'BCT111');
  bitAdminForm.append('audience_scope', 'all_students');
  const bitAdminUp = await fetch(`${baseUrl}/api/files/upload`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${adminToken}` },
    body: bitAdminForm
  });
  assert.equal(bitAdminUp.status, 200);
  const bitFileId = (await bitAdminUp.json()).files[0].id;

  // Unauthenticated visitor can read +2 files, stats, details, view, and download without login
  const guestPlus2FilesRes = await fetch(`${baseUrl}/api/files?semester=%2B2`);
  assert.equal(guestPlus2FilesRes.status, 200);
  const guestPlus2Files = await guestPlus2FilesRes.json();
  assert.equal(guestPlus2Files.some(f => f.id === phyFileId), true);
  assert.equal(guestPlus2Files.some(f => f.id === bitFileId), false);
  const guestPhyEntry = guestPlus2Files.find(f => f.id === phyFileId);
  assert.equal(guestPhyEntry.canDelete, false);
  assert.equal(guestPhyEntry.uploadedBy, null);

  const guestPlus2LibFilesRes = await fetch(`${baseUrl}/api/library/files?semester=%2B2&subject=Physics`);
  assert.equal(guestPlus2LibFilesRes.status, 200);
  const guestPlus2LibFiles = await guestPlus2LibFilesRes.json();
  assert.equal(guestPlus2LibFiles.some(f => f.id === phyFileId), true);
  assert.equal(guestPlus2LibFiles.find(f => f.id === phyFileId).uploadedBy, null);
  assert.equal(guestPlus2LibFiles.find(f => f.id === phyFileId).canDelete, false);

  const guestPlus2StatsRes = await fetch(`${baseUrl}/api/library/stats?semester=%2B2`);
  assert.equal(guestPlus2StatsRes.status, 200);
  const guestPlus2Stats = await guestPlus2StatsRes.json();
  assert.equal(guestPlus2Stats.some(s => s.subject === 'Physics' && s.semester === '+2'), true);

  const guestDetailRes = await fetch(`${baseUrl}/api/files/${phyFileId}`);
  assert.equal(guestDetailRes.status, 200);
  const guestDetail = await guestDetailRes.json();
  assert.equal(guestDetail.id, phyFileId);
  assert.equal(guestDetail.uploadedBy, null);
  assert.equal(guestDetail.canDelete, false);

  const guestViewRes = await fetch(`${baseUrl}/api/files/${phyFileId}/view`);
  assert.equal(guestViewRes.status, 200);
  const guestDownloadRes = await fetch(`${baseUrl}/api/files/${phyFileId}/download`);
  assert.equal(guestDownloadRes.status, 200);

  // Unauthenticated visitor MUST stay blocked from BIT files and all write endpoints
  assert.equal((await fetch(`${baseUrl}/api/files`)).status, 401);
  assert.equal((await fetch(`${baseUrl}/api/files/${bitFileId}`)).status, 401);
  assert.equal((await fetch(`${baseUrl}/api/files/${bitFileId}/view`)).status, 401);
  assert.equal((await fetch(`${baseUrl}/api/files/${bitFileId}/download`)).status, 401);
  assert.equal((await fetch(`${baseUrl}/api/files/${bitFileId}/office-preview-url`)).status, 401);
  assert.equal((await fetch(`${baseUrl}/api/files/99999999`)).status, 401);
  assert.equal((await fetch(`${baseUrl}/api/files/${phyFileId}`, { method: 'DELETE' })).status, 401);
  assert.equal((await fetch(`${baseUrl}/api/files/${phyFileId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title: 'Should Fail' })
  })).status, 401);
  const guestUploadForm = new FormData();
  guestUploadForm.append('files', new Blob(['nope'], { type: 'application/pdf' }), 'nope.pdf');
  guestUploadForm.append('semester', '+2');
  guestUploadForm.append('subject', 'Physics');
  assert.equal((await fetch(`${baseUrl}/api/files/upload`, { method: 'POST', body: guestUploadForm })).status, 401);

  // Also test office-preview-url allows public +2 PPTX (uploaded by admin) and stays 401 on BIT PPTX
  const pptForm = new FormData();
  pptForm.append('files', new Blob(['fake ppt'], { type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' }), 'slides.pptx');
  pptForm.append('semester', '+2');
  pptForm.append('subject', 'Physics');
  const pptUp = await fetch(`${baseUrl}/api/files/upload`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${adminToken}` },
    body: pptForm
  });
  assert.equal(pptUp.status, 200);
  const pptFileId = (await pptUp.json()).files[0].id;
  const guestOfficeRes = await fetch(`${baseUrl}/api/files/${pptFileId}/office-preview-url`);
  assert.equal(guestOfficeRes.status, 200);
  await fetch(`${baseUrl}/api/files/${pptFileId}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${adminToken}` }
  });
  await fetch(`${baseUrl}/api/files/${bitFileId}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${adminToken}` }
  });

  // Teacher still blocked from unassigned BIT subject ELX111
  const bitUnauthForm = new FormData();
  bitUnauthForm.append('files', new Blob(['elx'], { type: 'application/pdf' }), 'elx.pdf');
  bitUnauthForm.append('semester', 'Semester 1');
  bitUnauthForm.append('subject', 'ELX111');
  const bitUnauthRes = await fetch(`${baseUrl}/api/files/upload`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${teacherToken}` },
    body: bitUnauthForm
  });
  assert.equal(bitUnauthRes.status, 403);

  // Teacher sees Physics note with canDelete: false in +2 API queries
  const teacherPlus2Files = await fetch(`${baseUrl}/api/library/files?semester=%2B2&subject=Physics`, {
    headers: { Authorization: `Bearer ${teacherToken}` }
  });
  assert.equal(teacherPlus2Files.status, 200);
  const teacherPlus2List = await teacherPlus2Files.json();
  assert.equal(teacherPlus2List.find(f => f.id === phyFileId).canDelete, false);

  // Student sees Physics note in +2 API queries, NOT in BIT API queries
  const stuPlus2Files = await fetch(`${baseUrl}/api/library/files?semester=%2B2&subject=Physics`, {
    headers: { Authorization: `Bearer ${studentToken}` }
  });
  assert.equal(stuPlus2Files.status, 200);
  const stuPlus2List = await stuPlus2Files.json();
  assert.equal(stuPlus2List.some(f => f.id === phyFileId), true);
  assert.equal(stuPlus2List[0].canDelete, false);

  const bitFilesRes = await fetch(`${baseUrl}/api/files`, {
    headers: { Authorization: `Bearer ${studentToken}` }
  });
  assert.equal(bitFilesRes.status, 200);
  const bitFiles = await bitFilesRes.json();
  assert.equal(bitFiles.some(f => f.id === phyFileId), false, '+2 notes must not leak into BIT /api/files');

  const bitStatsRes = await fetch(`${baseUrl}/api/library/stats`, {
    headers: { Authorization: `Bearer ${studentToken}` }
  });
  assert.equal(bitStatsRes.status, 200);
  const bitStats = await bitStatsRes.json();
  assert.equal(bitStats.some(s => s.subject === 'Physics' || s.semester === '+2'), false, '+2 stats must not leak into BIT stats');

  // Admin can rename & delete +2 note cleanly
  const patchRes = await fetch(`${baseUrl}/api/files/${phyFileId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
    body: JSON.stringify({ title: 'Fluid Statics Renamed' })
  });
  assert.equal(patchRes.status, 200);

  const delRes = await fetch(`${baseUrl}/api/files/${phyFileId}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${adminToken}` }
  });
  assert.equal(delRes.status, 200);
});

test('library.html busts cache for syllabus-helper.js and isolates +2 subjects from BIT syllabus', () => {
  const libraryHtml = fs.readFileSync(path.join(ROOT, 'public/library.html'), 'utf8');
  assert.match(libraryHtml, /<script src="syllabus-helper\.js\?v=28"><\/script>/);
  assert.equal(libraryHtml.includes('syllabus-helper.js?v=26'), false);
  assert.match(libraryHtml, /loadPlus2DirectFallback/);
  assert.match(libraryHtml, /if \(typeof IS_PLUS2_MODE !== 'undefined' && IS_PLUS2_MODE && rawSemester !== '\+2'\) return;/);

  const swJs = fs.readFileSync(path.join(ROOT, 'public/sw.js'), 'utf8');
  assert.match(swJs, /const SW_VERSION = 'v28'/);
  assert.match(swJs, /url\.pathname[\s\S]*\/syllabus-helper\.js/);

  const vercelJson = JSON.parse(fs.readFileSync(path.join(ROOT, 'vercel.json'), 'utf8'));
  const firstSource = vercelJson.headers?.[0]?.source || '';
  assert.match(firstSource, /syllabus-helper/);
});
