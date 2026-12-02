'use strict';

const os = require('os');
const path = require('path');
const fs = require('fs');
const vm = require('vm');
const http = require('http');

const testDbPath = path.join(os.tmpdir(), `library_syl_progress_${Date.now()}_${Math.random().toString(36).slice(2)}.db`);
process.env.NODE_ENV = 'test';
process.env.DB_PATH = testDbPath;
process.env.TEACHER_ONBOARDING_ENABLED = 'false';

const test = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');

const ROOT = path.resolve(__dirname, '..');

function loadTsModuleExports(relPath) {
  const fullPath = path.join(ROOT, relPath);
  const src = fs.readFileSync(fullPath, 'utf8');
  const transformed = src
    .replace(/^import\s+[\s\S]*?from\s+['"][^'"]+['"];\s*$/gm, '')
    .replace(/export\s+const\s+([A-Za-z0-9_]+)\s*:\s*[^=]+=/g, 'exports.$1 =')
    .replace(/export\s+const\s+([A-Za-z0-9_]+)\s*=/g, 'exports.$1 =');
  const mod = { exports: {} };
  vm.runInNewContext(transformed, { module: mod, exports: mod.exports }, { filename: fullPath });
  return mod.exports;
}

function loadAppDataFromMobileTs() {
  const part1 = loadTsModuleExports('mobile/constants/syllabusPart1.ts');
  const part2 = loadTsModuleExports('mobile/constants/syllabusPart2.ts');
  const part3 = loadTsModuleExports('mobile/constants/syllabusPart3.ts');
  const part4 = loadTsModuleExports('mobile/constants/syllabusPart4.ts');
  const electivesMod = loadTsModuleExports('mobile/constants/syllabusElectives.ts');

  return {
    programInfo: part1.BIT_PROGRAM_INFO,
    clusters: part1.ELECTIVE_CLUSTERS,
    semesters: [
      ...part1.SEMESTERS_PART_1,
      ...part2.SEMESTERS_PART_2,
      ...part3.SEMESTERS_PART_3,
      ...part4.SEMESTERS_PART_4
    ],
    electives: electivesMod.ELECTIVE_COURSES
  };
}

function loadWebAppData() {
  return JSON.parse(fs.readFileSync(path.join(ROOT, 'public/syllabus-app-data.json'), 'utf8'));
}

function loadLegacySyllabusData() {
  return JSON.parse(fs.readFileSync(path.join(ROOT, 'public/syllabus-data.json'), 'utf8'));
}

function createFakeElement(id) {
  const classes = new Set();
  return {
    id,
    innerHTML: '',
    textContent: '',
    scrollTop: 99,
    style: { display: '', overflow: '' },
    classList: {
      add: (c) => classes.add(c),
      remove: (c) => classes.delete(c),
      contains: (c) => classes.has(c)
    }
  };
}

test('public/syllabus-app-data.json is 100% identical to mobile TS syllabus sources', () => {
  const mobileData = JSON.parse(JSON.stringify(loadAppDataFromMobileTs()));
  const webAppData = loadWebAppData();

  assert.deepStrictEqual(webAppData, mobileData);
  assert.equal(webAppData.semesters.length, 8);
  assert.equal(webAppData.electives.length, 15);
  assert.equal(webAppData.clusters.length, 5);
});

test('SyllabusHelper preserves legacy exports and resolves all 60 app courses accurately', () => {
  const SyllabusHelper = require('../public/syllabus-helper.js');
  const legacyData = loadLegacySyllabusData();
  const appData = loadWebAppData();

  const legacyCourses = SyllabusHelper.getAllCourses(legacyData);
  assert.equal(legacyCourses.length, 57);
  const legacySemesters = SyllabusHelper.getFormattedSemesters(legacyData);
  assert.ok(legacySemesters.length >= 8);

  const appCourses = SyllabusHelper.getAllAppCourses(appData);
  assert.equal(appCourses.length, 60);
  assert.equal(appCourses.some(c => c.isElectiveSlot), false);

  for (const c of appCourses) {
    const resolved = SyllabusHelper.findAppCourse(appData, { code: c.code, title: c.title });
    assert.ok(resolved, `Expected to resolve app course ${c.code} - ${c.title}`);
    assert.equal(resolved.title, c.title);
  }

  for (const el of appData.electives) {
    assert.equal(el.code, 'ELE');
    const resolved = SyllabusHelper.findAppCourse(appData, { code: 'ELE', title: el.title });
    assert.ok(resolved, `Expected elective ${el.title} to resolve`);
    assert.equal(resolved.title, el.title);
  }

  const cit111Legacy = legacyCourses.find(c => c.code === 'CIT111');
  assert.ok(cit111Legacy);
  const cit111App = SyllabusHelper.findAppCourse(appData, cit111Legacy);
  assert.ok(cit111App);
  assert.equal(cit111App.code, 'CIT111');
  assert.equal(cit111App.title, 'Computer Programming, I (C)');

  const renamed = SyllabusHelper.findAppCourse(appData, {
    code: 'CIT112',
    title: 'Basics of IT (Teacher Custom Title)',
    originalTitle: 'Basics of IT (Teacher Custom Title)'
  });
  assert.ok(renamed);
  assert.equal(renamed.code, 'CIT112');
  assert.equal(renamed.title, 'Basics of IT');

  const trickyCodesOrTitles = ['CIT123', 'CIT124', 'CIT225', 'CIT324', 'CIT412', 'CIT423', 'CIT113', 'IOT and Smart Technologies', 'Mobile Ad Hoc Network'];
  for (const q of trickyCodesOrTitles) {
    const appCourse = SyllabusHelper.findAppCourse(appData, q);
    assert.ok(appCourse, `Missing tricky app course: ${q}`);
    const units = SyllabusHelper.getCourseUnitsPreferApp(appData, {
      code: appCourse.code,
      title: appCourse.title,
      contents: ''
    });
    assert.equal(units.length, appCourse.units.length);
    const nums = units.map(u => Number(u.num));
    assert.equal(new Set(nums).size, nums.length, `Duplicate unit numbers detected for ${q}`);
    assert.deepStrictEqual(nums, appCourse.units.map(u => u.unitNumber));
    assert.ok(units.every(u => u.fromAppSyllabus === true));
  }
});

test('library.html script syntax compiles cleanly and cache/SWR rules include syllabus-app-data.json', () => {
  const libraryHtml = fs.readFileSync(path.join(ROOT, 'public/library.html'), 'utf8');

  const scriptRegex = /<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi;
  let match;
  let inlineCount = 0;
  while ((match = scriptRegex.exec(libraryHtml)) !== null) {
    inlineCount += 1;
    assert.doesNotThrow(() => {
      new vm.Script(match[1], { filename: `library.html#script-${inlineCount}` });
    });
  }
  assert.ok(inlineCount >= 1, 'Expected at least one inline script in library.html');

  assert.match(libraryHtml, /<script src="syllabus-helper\.js\?v=26"><\/script>/);
  assert.match(libraryHtml, /id="syllabusPopupOverlay"/);
  assert.match(libraryHtml, /id="dViewSyllabusBtn"/);
  assert.match(libraryHtml, /id="syllabusPopupFullBtn"/);
  assert.match(libraryHtml, /id="syllabusPopupBody"/);
  assert.match(libraryHtml, /openDrawerSubjectSyllabus/);
  assert.match(libraryHtml, /openDrawerChapterSyllabus/);
  assert.match(libraryHtml, /openCourseSyllabusByTitle/);
  assert.match(libraryHtml, /openSearchChapterSyllabus/);
  assert.match(libraryHtml, /loadAppSyllabusData/);
  assert.match(libraryHtml, /getCourseUnitsPreferApp/);
  assert.match(libraryHtml, /\/api\/library\/syllabus-progress/);
  assert.match(libraryHtml, /handleSyllabusTopicCheckboxChange/);
  assert.match(libraryHtml, /handleSyllabusUnitBulkToggle/);
  assert.match(libraryHtml, /toggleFileMenu/);

  assert.equal(/view-syllabus-pill-btn[^>]*syllabus\.html/i.test(libraryHtml), false);

  const swJs = fs.readFileSync(path.join(ROOT, 'public/sw.js'), 'utf8');
  assert.match(swJs, /const SW_VERSION = 'v27'/);
  assert.match(swJs, /\/syllabus-app-data\.json/);

  const swrPublic = fs.readFileSync(path.join(ROOT, 'public/swr.js'), 'utf8');
  const swrModule = fs.readFileSync(path.join(ROOT, 'public/js/swr.js'), 'utf8');
  assert.match(swrPublic, /syllabus-\(\?:app-\)\?data\\\.json/);
  assert.match(swrModule, /syllabus-\(\?:app-\)\?data\\\.json/);

  const serverJs = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8');
  assert.match(serverJs, /syllabus-app-data\.json/);
});

test('library.html renderFileActions shows only View for students and View + 3-dot menu (no Get) for teacher/editable rows', () => {
  const libraryHtml = fs.readFileSync(path.join(ROOT, 'public/library.html'), 'utf8');
  const startMarker = 'function getFileBadge(filename) {';
  const endMarker = 'window.openInlineFilePreview = async function';
  const startIdx = libraryHtml.indexOf(startMarker);
  const endIdx = libraryHtml.indexOf(endMarker);
  assert.ok(startIdx !== -1 && endIdx !== -1 && endIdx > startIdx);
  const snippet = libraryHtml.slice(startIdx, endIdx);

  const makeCtx = (role, assignedSubjects = []) => ({
    window: {
      ACADEMIC_CONTEXT: { role, assignedSubjects }
    },
    escapeHtml: (s) => String(s || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;'),
    escapeJs: (s) => String(s || '').replace(/\\/g, '\\\\').replace(/'/g, "\\'")
  });

  // 1. Student view: ONLY View, NO Get, NO 3-dot menu, NO Rename/Delete
  const studentCtx = makeCtx('student');
  vm.createContext(studentCtx);
  vm.runInContext(snippet, studentCtx);
  const studentRowHtml = studentCtx.renderFileActions({
    id: 42,
    originalName: 'agile-notes.pdf',
    title: 'Agile Notes',
    subject: 'Software Engineering',
    canDelete: false
  }, false, false);
  assert.match(studentRowHtml, /btn-note-view/);
  assert.match(studentRowHtml, /<span>View<\/span>/);
  assert.equal(/btn-file-get/i.test(studentRowHtml), false, 'Student note row must NOT render Get button');
  assert.equal(/>Get<\/a>/i.test(studentRowHtml), false, 'Student note row must NOT render Get link');
  assert.equal(/file-menu-wrap/i.test(studentRowHtml), false, 'Student note row must NOT render 3-dot menu');
  assert.equal(/Rename/i.test(studentRowHtml), false);
  assert.equal(/Delete/i.test(studentRowHtml), false);

  // 2. Teacher view (search or drawer): View + 3-dot menu with Open in New Tab, Rename, Delete (NO Get, NO standalone Rename/Delete buttons)
  const teacherCtx = makeCtx('teacher', [{ code: 'CIT212', name: 'Software Engineering' }]);
  vm.createContext(teacherCtx);
  vm.runInContext(snippet, teacherCtx);
  const teacherRowHtml = teacherCtx.renderFileActions({
    id: 99,
    originalName: '02. Agile Software Development 1.0 (1).pdf',
    title: '02. Agile Software Development 1.0 (1)',
    subject: 'Software Engineering',
    canDelete: true
  }, false, true);
  assert.match(teacherRowHtml, /btn-note-view/);
  assert.match(teacherRowHtml, /<span>View<\/span>/);
  assert.match(teacherRowHtml, /class="file-menu-wrap"/);
  assert.match(teacherRowHtml, /class="file-menu-trigger"/);
  assert.match(teacherRowHtml, /class="file-dropdown-menu"/);
  assert.match(teacherRowHtml, /Open in New Tab/);
  assert.match(teacherRowHtml, /<span>Rename<\/span>/);
  assert.match(teacherRowHtml, /<span>Delete<\/span>/);
  assert.match(teacherRowHtml, /editLibraryFilePrompt\(99/);
  assert.match(teacherRowHtml, /deleteLibraryFile\(99/);
  assert.equal(/btn-file-get/i.test(teacherRowHtml), false, 'Teacher row must NOT render Get button');
  assert.equal(/btn-file-rename/i.test(teacherRowHtml), false, 'Teacher row must NOT render standalone Rename button');
  assert.equal(/btn-file-delete/i.test(teacherRowHtml), false, 'Teacher row must NOT render standalone Delete button');

  // 3. Teacher searching for a file in their assigned subject even if f.canDelete is false
  const teacherSearchHtml = teacherCtx.renderFileActions({
    id: 101,
    originalName: 'scrum.pdf',
    title: 'Scrum Guide',
    subject: 'Software Engineering',
    canDelete: false
  }, true, false);
  assert.match(teacherSearchHtml, /class="file-menu-wrap"/);
  assert.equal(/btn-file-get/i.test(teacherSearchHtml), false);
});

test('library.html syllabus popup modal renders exact app Subject/Chapter views, topic checkboxes, role labels, and toggles progress', async () => {
  const SyllabusHelper = require('../public/syllabus-helper.js');
  const appData = loadWebAppData();
  const legacyData = loadLegacySyllabusData();
  const libraryHtml = fs.readFileSync(path.join(ROOT, 'public/library.html'), 'utf8');

  const startMarker = 'let SYLLABUS_DATA = null;';
  const endMarker = 'async function init() {';
  const startIdx = libraryHtml.indexOf(startMarker);
  const endIdx = libraryHtml.indexOf(endMarker);
  assert.ok(startIdx !== -1 && endIdx !== -1 && endIdx > startIdx);
  const snippet = libraryHtml.slice(startIdx, endIdx);

  const elements = {
    syllabusPopupOverlay: createFakeElement('syllabusPopupOverlay'),
    syllabusPopupMetaRow: createFakeElement('syllabusPopupMetaRow'),
    syllabusPopupTitle: createFakeElement('syllabusPopupTitle'),
    syllabusPopupFullBtn: createFakeElement('syllabusPopupFullBtn'),
    syllabusPopupBody: createFakeElement('syllabusPopupBody'),
    drawerOverlay: createFakeElement('drawerOverlay')
  };

  const postedPayloads = [];
  const serverTopics = new Map();

  const sandbox = {
    SEM_MAP: { I: 'Semester 1', II: 'Semester 2', III: 'Semester 3', VII: 'Semester 7', VIII: 'Semester 8', Electives: 'Electives' },
    localStorage: { getItem: () => null, setItem: () => {} },
    document: {
      body: { style: { overflow: '' } },
      getElementById: (id) => elements[id] || null
    },
    window: {
      SyllabusHelper,
      ACADEMIC_CONTEXT: null,
      IS_AUTHENTICATED: true
    },
    fetch: async (url, opts = {}) => {
      if (String(url).startsWith('/api/library/syllabus-progress') && (!opts.method || opts.method === 'GET')) {
        const u = new URL(`http://localhost${url}`);
        const sk = u.searchParams.get('subjectKey');
        if (sk) {
          return { ok: true, json: async () => ({ subjectKey: sk, completedTopics: Array.from(serverTopics.get(sk) || []) }) };
        }
        const progressBySubject = {};
        serverTopics.forEach((set, k) => { progressBySubject[k] = Array.from(set); });
        return { ok: true, json: async () => ({ progressBySubject }) };
      }
      if (String(url).startsWith('/api/library/syllabus-progress') && opts.method === 'POST') {
        const body = JSON.parse(opts.body);
        postedPayloads.push(body);
        const set = serverTopics.get(body.subjectKey) || new Set();
        (body.updates || []).forEach(u => {
          if (u.completed) set.add(u.topicKey);
          else set.delete(u.topicKey);
        });
        serverTopics.set(body.subjectKey, set);
        return { ok: true, json: async () => ({ success: true, subjectKey: body.subjectKey, completedTopics: Array.from(set) }) };
      }
      return { ok: false, json: async () => ({}) };
    },
    showToast: () => {},
    escapeHtml: (s) => String(s || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;'),
    escapeJs: (s) => String(s || '').replace(/\\/g, '\\\\').replace(/'/g, "\\'")
  };
  sandbox.window.window = sandbox.window;
  vm.createContext(sandbox);
  vm.runInContext(
    `${snippet}\nvar __testState = { setData(l, a) { SYLLABUS_DATA = l; APP_SYLLABUS_DATA = a; }, getCourses() { return ALL_COURSES; } };`,
    sandbox,
    { filename: 'library-syllabus-modal-slice.js' }
  );

  sandbox.__testState.setData(legacyData, appData);
  sandbox.syncCustomCourses();
  const courses = sandbox.__testState.getCourses();

  // 1. Subject view for CIT111 (comma spacing mismatch in legacy) with Teacher "Teaching Progress"
  sandbox.window.ACADEMIC_CONTEXT = { role: 'teacher' };
  const cit111 = courses.find(c => c.code === 'CIT111');
  await sandbox.openLibrarySyllabusModal(cit111, null);
  assert.equal(elements.syllabusPopupOverlay.classList.contains('open'), true);
  assert.equal(elements.syllabusPopupFullBtn.style.display, 'none');
  assert.equal(elements.syllabusPopupTitle.textContent, 'Computer Programming, I (C)');
  assert.match(elements.syllabusPopupBody.innerHTML, /Teaching Progress/);
  assert.match(elements.syllabusPopupBody.innerHTML, /syl-topic-checkbox-input/);
  assert.match(elements.syllabusPopupBody.innerHTML, /ondblclick/);
  assert.match(elements.syllabusPopupBody.innerHTML, /References|Textbooks/);
  assert.doesNotMatch(elements.syllabusPopupBody.innerHTML, /Course Description|Course Objectives|Course Outcomes/);
  assert.doesNotMatch(elements.syllabusPopupBody.innerHTML, /syl-topic-edit-btn|syl-topic-custom-tag/);
  assert.doesNotMatch(elements.syllabusPopupMetaRow.innerHTML, /Hrs\s+Hrs|Credits\s+Credits/i);

  // 2. Student role displays "Revision Progress"
  sandbox.window.ACADEMIC_CONTEXT = { role: 'student' };
  await sandbox.openLibrarySyllabusModal(cit111, null);
  assert.match(elements.syllabusPopupBody.innerHTML, /Revision Progress/);

  // 3. Elective view (shared ELE code, totalHours already includes "hrs")
  const iotCourse = courses.find(c => /IOT and Smart Technologies/i.test(c.title));
  assert.ok(iotCourse);
  await sandbox.openLibrarySyllabusModal(iotCourse, null);
  assert.equal(elements.syllabusPopupTitle.textContent, 'IOT and Smart Technologies');
  assert.match(elements.syllabusPopupMetaRow.innerHTML, /3 Credits/);
  assert.match(elements.syllabusPopupMetaRow.innerHTML, /45 hrs/);
  assert.doesNotMatch(elements.syllabusPopupMetaRow.innerHTML, /45 hrs Hrs/i);

  // 4. Chapter-only view for CIT212 Unit 2 (Agile Software Development) + interactive topic check + unit bulk toggle
  const cit212 = courses.find(c => c.code === 'CIT212');
  assert.ok(cit212);
  await sandbox.openLibrarySyllabusModal(cit212, 2);
  assert.equal(elements.syllabusPopupFullBtn.style.display, 'inline-flex');
  assert.equal(elements.syllabusPopupTitle.textContent, 'Unit 2: Agile Software Development');
  assert.match(elements.syllabusPopupBody.innerHTML, /0 \/ 5 topics finished \(0%\)/);
  assert.match(elements.syllabusPopupBody.innerHTML, /2\.4 Scrum methodology/);
  assert.equal(elements.syllabusPopupBody.innerHTML.includes('Unit 1</span>'), false);

  // Toggle one topic checkbox
  sandbox.handleSyllabusTopicCheckboxChange({
    checked: true,
    dataset: {
      subjectKey: 'CIT212::software engineering',
      unitNumber: '2',
      topicKey: 'unit:2:topic:3',
      topicText: '2.4 Scrum methodology'
    }
  });
  await new Promise(r => setTimeout(r, 10));
  assert.equal(postedPayloads.length, 1);
  assert.match(elements.syllabusPopupBody.innerHTML, /1 \/ 5 topics finished \(20%\)/);
  assert.match(elements.syllabusPopupBody.innerHTML, /1\/5/);
  assert.match(elements.syllabusPopupBody.innerHTML, /syl-popup-topic-item completed/);

  // Bulk "Mark all" on Unit 2
  const unitInputs = [0, 1, 2, 3, 4].map(idx => ({
    dataset: {
      subjectKey: 'CIT212::software engineering',
      unitNumber: '2',
      topicKey: `unit:2:topic:${idx}`,
      topicText: `Topic ${idx}`
    }
  }));
  sandbox.handleSyllabusUnitBulkToggle({
    dataset: { subjectKey: 'CIT212::software engineering', markAll: '1' },
    closest: () => ({ querySelectorAll: () => unitInputs })
  });
  await new Promise(r => setTimeout(r, 10));
  assert.match(elements.syllabusPopupBody.innerHTML, /5 \/ 5 topics finished \(100%\)/);
  assert.match(elements.syllabusPopupBody.innerHTML, /syl-unit-progress-pill all-done/);
  assert.match(elements.syllabusPopupBody.innerHTML, />\s*Clear\s*</);

  // 5. Switch from chapter view to full subject inside popup and retain progress
  sandbox.switchSyllabusPopupToFullSubject();
  assert.equal(elements.syllabusPopupFullBtn.style.display, 'none');
  assert.equal(elements.syllabusPopupTitle.textContent, 'Software Engineering');
  assert.match(elements.syllabusPopupBody.innerHTML, /Unit 1/);
  assert.match(elements.syllabusPopupBody.innerHTML, /5\/5/);

  // 6. Lab mode popup & switching back to Full Subject (e.g. ELX111)
  const elx111 = courses.find(c => c.code === 'ELX111');
  await sandbox.openLibrarySyllabusModal(elx111, null, 'Lab / Practical Work', 'lab');
  assert.equal(elements.syllabusPopupFullBtn.style.display, 'inline-flex');
  assert.equal(elements.syllabusPopupTitle.textContent, 'Lab / Practical Work');
  assert.match(elements.syllabusPopupBody.innerHTML, /Laboratory Work/);
  sandbox.switchSyllabusPopupToFullSubject();
  assert.equal(elements.syllabusPopupFullBtn.style.display, 'none');
  assert.equal(elements.syllabusPopupTitle.textContent, 'Basic Electronics');

  // 7. Teacher-renamed subject still displays canonical mobile app syllabus & escapes XSS
  await sandbox.openLibrarySyllabusModal({
    code: 'CIT112',
    title: 'Custom Teacher Title <script>alert(1)</script>',
    originalTitle: 'Custom Teacher Title <script>alert(1)</script>'
  }, null);
  assert.equal(elements.syllabusPopupTitle.textContent, 'Basics of IT');
  assert.equal(elements.syllabusPopupBody.innerHTML.includes('<script>alert(1)</script>'), false);

  // 8. Escape key / close restores scroll when drawer is closed, preserves lock if drawer is open
  elements.drawerOverlay.classList.add('open');
  sandbox.closeLibrarySyllabusModal();
  assert.equal(elements.syllabusPopupOverlay.classList.contains('open'), false);
  assert.equal(sandbox.document.body.style.overflow, 'hidden');

  await sandbox.openLibrarySyllabusModal(cit111, null);
  elements.drawerOverlay.classList.remove('open');
  sandbox.closeLibrarySyllabusModal();
  assert.equal(sandbox.document.body.style.overflow, '');

  // 9. Custom course without app syllabus gets no chapter "View Syllabus" button
  assert.equal(
    sandbox.renderViewSyllabusChapterBtnHtml(
      { title: 'Random Custom <script>alert(1)</script>', code: 'COURSE', isCustom: true },
      1,
      'Unit 1: Custom'
    ),
    ''
  );
});

test('API /api/library/syllabus-progress persists strictly per user (teacher vs student isolation)', async (t) => {
  const app = require('../server');
  const db = require('../db');
  const { ensureSyllabusProgressSchema } = require('../lib/syllabus-progress');

  await db.initSchema();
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

  const teacher1Pass = 'TeachOne123!';
  const teacher2Pass = 'TeachTwo123!';
  const student1Pass = 'StudOne123!';
  const student2Pass = 'StudTwo123!';

  await db.run(
    `INSERT INTO students (studentId, name, email, role, passwordHash, semester, department, account_status) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    'syl_teacher_1', 'Teacher One', 't1_syl@gandaki.edu.np', 'teacher', bcrypt.hashSync(teacher1Pass, 10), '3', 'BIT', 'active'
  );
  await db.run(
    `INSERT INTO students (studentId, name, email, role, passwordHash, semester, department, account_status) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    'syl_teacher_2', 'Teacher Two', 't2_syl@gandaki.edu.np', 'teacher', bcrypt.hashSync(teacher2Pass, 10), '3', 'BIT', 'active'
  );
  await db.run(
    `INSERT INTO students (studentId, name, email, role, passwordHash, semester, department, account_status) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    'syl_student_1', 'Student One', 's1_syl@gandaki.edu.np', 'student', bcrypt.hashSync(student1Pass, 10), 'Semester 3', 'BIT', 'active'
  );
  await db.run(
    `INSERT INTO students (studentId, name, email, role, passwordHash, semester, department, account_status) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    'syl_student_2', 'Student Two', 's2_syl@gandaki.edu.np', 'student', bcrypt.hashSync(student2Pass, 10), 'Semester 3', 'BIT', 'active'
  );

  const login = async (identifier, password) => {
    const res = await fetch(`${baseUrl}/api/mobile/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier, password })
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    return body.token;
  };

  const t1Token = await login('syl_teacher_1', teacher1Pass);
  const t2Token = await login('syl_teacher_2', teacher2Pass);
  const s1Token = await login('syl_student_1', student1Pass);
  const s2Token = await login('syl_student_2', student2Pass);

  // 1. Unauthenticated requests rejected
  const unauthGet = await fetch(`${baseUrl}/api/library/syllabus-progress`);
  assert.equal(unauthGet.status, 401);
  const unauthPost = await fetch(`${baseUrl}/api/library/syllabus-progress`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ subjectKey: 'CIT212::software engineering', topicKey: 'unit:2:topic:0', completed: true })
  });
  assert.equal(unauthPost.status, 401);

  // 2. Validation checks
  const badPost = await fetch(`${baseUrl}/api/library/syllabus-progress`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${t1Token}` },
    body: JSON.stringify({ subjectKey: '', updates: [] })
  });
  assert.equal(badPost.status, 400);

  // 3. Teacher 1 checks topics they finished teaching
  const subjKey = 'CIT212::software engineering';
  const t1Save = await fetch(`${baseUrl}/api/library/syllabus-progress`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${t1Token}` },
    body: JSON.stringify({
      subjectKey: subjKey,
      updates: [
        { topicKey: 'unit:2:topic:0', unitNumber: 2, topicText: '2.1 Agile methods', completed: true },
        { topicKey: 'unit:2:topic:1', unitNumber: 2, topicText: '2.2 Plan-driven and agile development', completed: true }
      ]
    })
  });
  assert.equal(t1Save.status, 200);
  const t1SavedBody = await t1Save.json();
  assert.deepStrictEqual(t1SavedBody.completedTopics, ['unit:2:topic:0', 'unit:2:topic:1']);

  // 4. Teacher 2, Student 1, Student 2 must NOT see Teacher 1's checked topics
  const t2Get = await fetch(`${baseUrl}/api/library/syllabus-progress?subjectKey=${encodeURIComponent(subjKey)}`, {
    headers: { Authorization: `Bearer ${t2Token}` }
  });
  assert.equal(t2Get.status, 200);
  assert.deepStrictEqual((await t2Get.json()).completedTopics, []);

  const s1GetInitial = await fetch(`${baseUrl}/api/library/syllabus-progress?subjectKey=${encodeURIComponent(subjKey)}`, {
    headers: { Authorization: `Bearer ${s1Token}` }
  });
  assert.equal(s1GetInitial.status, 200);
  assert.deepStrictEqual((await s1GetInitial.json()).completedTopics, []);

  // 5. Student 1 marks topic 4 for revision; Student 2 & Teacher 1 remain independent
  const s1Save = await fetch(`${baseUrl}/api/library/syllabus-progress`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${s1Token}` },
    body: JSON.stringify({
      subjectKey: subjKey,
      topicKey: 'unit:2:topic:3',
      unitNumber: 2,
      topicText: '2.4 Scrum methodology',
      completed: true
    })
  });
  assert.equal(s1Save.status, 200);
  assert.deepStrictEqual((await s1Save.json()).completedTopics, ['unit:2:topic:3']);

  const s2Get = await fetch(`${baseUrl}/api/library/syllabus-progress?subjectKey=${encodeURIComponent(subjKey)}`, {
    headers: { Authorization: `Bearer ${s2Token}` }
  });
  assert.deepStrictEqual((await s2Get.json()).completedTopics, []);

  // 6. Teacher 1 unchecks one topic, keeps the other, and lists all subjects
  const t1Uncheck = await fetch(`${baseUrl}/api/library/syllabus-progress`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${t1Token}` },
    body: JSON.stringify({
      subjectKey: subjKey,
      topicKey: 'unit:2:topic:0',
      completed: false
    })
  });
  assert.equal(t1Uncheck.status, 200);
  assert.deepStrictEqual((await t1Uncheck.json()).completedTopics, ['unit:2:topic:1']);

  const t1All = await fetch(`${baseUrl}/api/library/syllabus-progress`, {
    headers: { Authorization: `Bearer ${t1Token}` }
  });
  assert.equal(t1All.status, 200);
  assert.deepStrictEqual((await t1All.json()).progressBySubject, {
    [subjKey]: ['unit:2:topic:1']
  });

  // 7. Per-user custom & edited topics (/api/library/syllabus-topics)
  const unauthTopicsGet = await fetch(`${baseUrl}/api/library/syllabus-topics?subjectKey=${encodeURIComponent(subjKey)}`);
  assert.equal(unauthTopicsGet.status, 401);

  const emptyTextTopicPost = await fetch(`${baseUrl}/api/library/syllabus-topics`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${t1Token}` },
    body: JSON.stringify({ subjectKey: subjKey, topicKey: 'unit:2:topic:0', unitNumber: 2, topicText: '   ', isCustom: false })
  });
  assert.equal(emptyTextTopicPost.status, 400);

  // Teacher 1 edits a canonical topic and adds a custom topic
  const t1EditCanonical = await fetch(`${baseUrl}/api/library/syllabus-topics`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${t1Token}` },
    body: JSON.stringify({
      subjectKey: subjKey,
      topicKey: 'unit:2:topic:0',
      unitNumber: 2,
      topicText: '2.1 Agile & Lean Methods (Teacher 1 Edit)',
      isCustom: false
    })
  });
  assert.equal(t1EditCanonical.status, 200);
  const t1EditBody = await t1EditCanonical.json();
  assert.deepStrictEqual(t1EditBody.topicOverrides, {
    'unit:2:topic:0': '2.1 Agile & Lean Methods (Teacher 1 Edit)'
  });

  const t1AddCustom = await fetch(`${baseUrl}/api/library/syllabus-topics`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${t1Token}` },
    body: JSON.stringify({
      subjectKey: subjKey,
      topicKey: 'custom:t1_kanban_1',
      unitNumber: 2,
      topicText: 'Kanban Flow & Cycle Time (Teacher 1 Only)',
      isCustom: true
    })
  });
  assert.equal(t1AddCustom.status, 200);
  const t1AddBody = await t1AddCustom.json();
  assert.equal(t1AddBody.customTopics.length, 1);
  assert.equal(t1AddBody.customTopics[0].topicKey, 'custom:t1_kanban_1');

  // Mark Teacher 1's custom topic complete, then verify Teacher 2 & Student 1 do NOT see edits or custom topics
  await fetch(`${baseUrl}/api/library/syllabus-progress`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${t1Token}` },
    body: JSON.stringify({ subjectKey: subjKey, topicKey: 'custom:t1_kanban_1', unitNumber: 2, topicText: 'Kanban Flow & Cycle Time (Teacher 1 Only)', completed: true })
  });

  const t2TopicsGet = await fetch(`${baseUrl}/api/library/syllabus-topics?subjectKey=${encodeURIComponent(subjKey)}`, {
    headers: { Authorization: `Bearer ${t2Token}` }
  });
  assert.equal(t2TopicsGet.status, 200);
  const t2TopicsBody = await t2TopicsGet.json();
  assert.deepStrictEqual(t2TopicsBody.topicOverrides, {});
  assert.deepStrictEqual(t2TopicsBody.customTopics, []);

  const s1TopicsGet = await fetch(`${baseUrl}/api/library/syllabus-topics?subjectKey=${encodeURIComponent(subjKey)}`, {
    headers: { Authorization: `Bearer ${s1Token}` }
  });
  assert.equal(s1TopicsGet.status, 200);
  const s1TopicsBody = await s1TopicsGet.json();
  assert.deepStrictEqual(s1TopicsBody.topicOverrides, {});
  assert.deepStrictEqual(s1TopicsBody.customTopics, []);

  // Student 1 adds their own custom topic independently
  const s1AddCustom = await fetch(`${baseUrl}/api/library/syllabus-topics`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${s1Token}` },
    body: JSON.stringify({
      subjectKey: subjKey,
      unitNumber: 2,
      topicText: 'Student 1 Mock Exam Question Bank',
      isCustom: true
    })
  });
  assert.equal(s1AddCustom.status, 200);
  const s1AddBody = await s1AddCustom.json();
  assert.equal(s1AddBody.customTopics.length, 1);
  assert.match(s1AddBody.topic.topicKey, /^custom:/);

  // Teacher 1 sees only Teacher 1's customization, and deletes custom topic cleanly (removing progress too)
  const t1TopicsDel = await fetch(`${baseUrl}/api/library/syllabus-topics`, {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${t1Token}` },
    body: JSON.stringify({ subjectKey: subjKey, topicKey: 'custom:t1_kanban_1' })
  });
  assert.equal(t1TopicsDel.status, 200);
  const t1DelBody = await t1TopicsDel.json();
  assert.deepStrictEqual(t1DelBody.customTopics, []);
  assert.deepStrictEqual(t1DelBody.completedTopics, ['unit:2:topic:1']);

  // 8. Per-user topic reorder (/api/library/syllabus-topics/reorder)
  const badReorder = await fetch(`${baseUrl}/api/library/syllabus-topics/reorder`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${t1Token}` },
    body: JSON.stringify({ subjectKey: subjKey, sectionKey: 'invalid section', orderedKeys: ['unit:2:topic:0'] })
  });
  assert.equal(badReorder.status, 400);

  const reorderedKeys = ['unit:2:topic:3', 'unit:2:topic:0', 'unit:2:topic:1'];
  const t1Reorder = await fetch(`${baseUrl}/api/library/syllabus-topics/reorder`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${t1Token}` },
    body: JSON.stringify({ subjectKey: subjKey, sectionKey: 'unit:2', orderedKeys: reorderedKeys })
  });
  assert.equal(t1Reorder.status, 200);
  const t1ReorderBody = await t1Reorder.json();
  assert.deepStrictEqual(t1ReorderBody.topicOrders, { 'unit:2': reorderedKeys });

  const s1AfterReorder = await fetch(`${baseUrl}/api/library/syllabus-topics?subjectKey=${encodeURIComponent(subjKey)}`, {
    headers: { Authorization: `Bearer ${s1Token}` }
  });
  assert.deepStrictEqual((await s1AfterReorder.json()).topicOrders, {});
});

test('PostgreSQL (PGlite) schema & UPSERT/DELETE compatibility for syllabus_topic_progress and syllabus_user_topics', async () => {
  const { PGlite } = require('@electric-sql/pglite');
  const db = require('../db');
  const { createTransactionAdapter } = require('../lib/db-transaction');
  const {
    ensureSyllabusProgressSchema,
    getUserSyllabusProgress,
    saveUserSyllabusProgressUpdates,
    getUserSyllabusTopics,
    saveUserSyllabusTopic,
    deleteUserSyllabusTopic,
    saveUserSyllabusTopicOrder
  } = require('../lib/syllabus-progress');

  const pg = new PGlite();
  const createPgAdapter = (client) => {
    const adapter = createTransactionAdapter(
      {
        query: async (sql, args) => {
          const res = args && args.length > 0 ? await client.query(sql, args) : await client.query(sql);
          return { rows: res.rows, rowCount: res.affectedRows };
        }
      },
      true,
      db.formatRow,
      db.formatRows
    );
    adapter.isPostgres = true;
    adapter.exec = async (sql) => (client.exec ? client.exec(sql) : client.query(sql));
    return adapter;
  };

  const pgDb = createPgAdapter(pg);
  pgDb.withTransaction = async (fn) => pg.transaction(async (tx) => fn(createPgAdapter(tx)));

  await pgDb.exec(`CREATE TABLE students (studentId TEXT PRIMARY KEY, name TEXT NOT NULL, role TEXT DEFAULT 'student');`);
  await pgDb.run(`INSERT INTO students (studentId, name, role) VALUES (?, ?, ?)`, 'pg_teacher_1', 'PG Teacher', 'teacher');
  await pgDb.run(`INSERT INTO students (studentId, name, role) VALUES (?, ?, ?)`, 'pg_student_1', 'PG Student', 'student');

  await ensureSyllabusProgressSchema({ exec: pgDb.exec, isPostgres: true });

  const subjKey = 'CIT212::software engineering';
  const savedT = await saveUserSyllabusProgressUpdates(pgDb, 'pg_teacher_1', subjKey, [
    { topicKey: 'unit:2:topic:0', unitNumber: 2, topicText: '2.1 Agile methods', completed: true },
    { topicKey: 'unit:2:topic:1', unitNumber: 2, topicText: '2.2 Plan-driven and agile development', completed: true }
  ]);
  assert.deepStrictEqual(savedT.completedTopics, ['unit:2:topic:0', 'unit:2:topic:1']);

  // Idempotent upsert on conflict
  const upsertT = await saveUserSyllabusProgressUpdates(pgDb, 'pg_teacher_1', subjKey, [
    { topicKey: 'unit:2:topic:0', unitNumber: 2, topicText: '2.1 Agile methods (updated)', completed: true },
    { topicKey: 'unit:2:topic:1', unitNumber: 2, topicText: '2.2 Plan-driven and agile development', completed: false }
  ]);
  assert.deepStrictEqual(upsertT.completedTopics, ['unit:2:topic:0']);

  // Student remains isolated
  const studentProg = await getUserSyllabusProgress(pgDb, 'pg_student_1', subjKey);
  assert.deepStrictEqual(studentProg.completedTopics, []);

  // Per-user topics in PostgreSQL
  const pgTopicEdit = await saveUserSyllabusTopic(pgDb, 'pg_teacher_1', {
    subjectKey: subjKey,
    topicKey: 'unit:2:topic:0',
    unitNumber: 2,
    topicText: 'PG Custom Canonical Edit',
    isCustom: false
  });
  assert.deepStrictEqual(pgTopicEdit.topicOverrides, { 'unit:2:topic:0': 'PG Custom Canonical Edit' });

  const pgTopicAdd = await saveUserSyllabusTopic(pgDb, 'pg_teacher_1', {
    subjectKey: subjKey,
    topicKey: 'custom:pg_extra_1',
    unitNumber: 2,
    topicText: 'PG Added Topic',
    isCustom: true
  });
  assert.equal(pgTopicAdd.customTopics.length, 1);

  const pgStudentTopics = await getUserSyllabusTopics(pgDb, 'pg_student_1', subjKey);
  assert.deepStrictEqual(pgStudentTopics.topicOverrides, {});
  assert.deepStrictEqual(pgStudentTopics.customTopics, []);

  const pgDeleted = await deleteUserSyllabusTopic(pgDb, 'pg_teacher_1', subjKey, 'custom:pg_extra_1');
  assert.deepStrictEqual(pgDeleted.customTopics, []);

  const pgReordered = await saveUserSyllabusTopicOrder(pgDb, 'pg_teacher_1', subjKey, 'unit:2', ['unit:2:topic:2', 'unit:2:topic:0']);
  assert.deepStrictEqual(pgReordered.topicOrders, { 'unit:2': ['unit:2:topic:2', 'unit:2:topic:0'] });
  const pgStudentTopicsAfterOrder = await getUserSyllabusTopics(pgDb, 'pg_student_1', subjKey);
  assert.deepStrictEqual(pgStudentTopicsAfterOrder.topicOrders, {});
});

