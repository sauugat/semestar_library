const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..');

function loadTsModuleExports(relPath) {
  const fullPath = path.join(ROOT, relPath);
  const src = fs.readFileSync(fullPath, 'utf8');
  // Strip TS type imports and type annotations on exported const declarations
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

  // Legacy checks still intact (45 core/semester courses + 12 legacy electives = 57)
  const legacyCourses = SyllabusHelper.getAllCourses(legacyData);
  assert.equal(legacyCourses.length, 57);
  const legacySemesters = SyllabusHelper.getFormattedSemesters(legacyData);
  assert.ok(legacySemesters.length >= 8);

  // App courses check (45 non-slot core + 15 electives = 60)
  const appCourses = SyllabusHelper.getAllAppCourses(appData);
  assert.equal(appCourses.length, 60);
  assert.equal(appCourses.some(c => c.isElectiveSlot), false);

  // Every app course resolves back to itself identically
  for (const c of appCourses) {
    const resolved = SyllabusHelper.findAppCourse(appData, { code: c.code, title: c.title });
    assert.ok(resolved, `Expected to resolve app course ${c.code} - ${c.title}`);
    assert.equal(resolved.title, c.title);
  }

  // Shared "ELE" code never causes wrong elective collision
  for (const el of appData.electives) {
    assert.equal(el.code, 'ELE');
    const resolved = SyllabusHelper.findAppCourse(appData, { code: 'ELE', title: el.title });
    assert.ok(resolved, `Expected elective ${el.title} to resolve`);
    assert.equal(resolved.title, el.title);
  }

  // Legacy CIT111 comma spacing ("Computer Programming,I (C)") resolves to app "Computer Programming, I (C)"
  const cit111Legacy = legacyCourses.find(c => c.code === 'CIT111');
  assert.ok(cit111Legacy);
  const cit111App = SyllabusHelper.findAppCourse(appData, cit111Legacy);
  assert.ok(cit111App);
  assert.equal(cit111App.code, 'CIT111');
  assert.equal(cit111App.title, 'Computer Programming, I (C)');

  // Teacher-renamed subject still resolves via non-generic course code
  const renamed = SyllabusHelper.findAppCourse(appData, {
    code: 'CIT112',
    title: 'Basics of IT (Teacher Custom Title)',
    originalTitle: 'Basics of IT (Teacher Custom Title)'
  });
  assert.ok(renamed);
  assert.equal(renamed.code, 'CIT112');
  assert.equal(renamed.title, 'Basics of IT');

  // Known problematic courses get clean sequential unit numbers without lab/textbook duplicates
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

  // Extract inline <script> blocks (without src attribute) and validate JS syntax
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

  // Required UI & wiring markers in library.html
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

  // Ensure library View Syllabus triggers never navigate away to syllabus.html
  assert.equal(/view-syllabus-pill-btn[^>]*syllabus\.html/i.test(libraryHtml), false);

  // Verify SWR, SW, and Express cache rules include syllabus-app-data.json
  const swJs = fs.readFileSync(path.join(ROOT, 'public/sw.js'), 'utf8');
  assert.match(swJs, /const SW_VERSION = 'v37'/);
  assert.match(swJs, /\/syllabus-app-data\.json/);

  const swrPublic = fs.readFileSync(path.join(ROOT, 'public/swr.js'), 'utf8');
  const swrModule = fs.readFileSync(path.join(ROOT, 'public/js/swr.js'), 'utf8');
  assert.match(swrPublic, /syllabus-\(\?:app-\)\?data\\\.json/);
  assert.match(swrModule, /syllabus-\(\?:app-\)\?data\\\.json/);

  const serverJs = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8');
  assert.match(serverJs, /syllabus-app-data\.json/);
});

test('library.html syllabus popup modal renders exact app Subject and Chapter views and safely escapes HTML', async () => {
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

  const sandbox = {
    SEM_MAP: { I: 'Semester 1', II: 'Semester 2', VII: 'Semester 7', VIII: 'Semester 8', Electives: 'Electives' },
    localStorage: { getItem: () => null, setItem: () => {} },
    document: {
      body: { style: { overflow: '' } },
      getElementById: (id) => elements[id] || null
    },
    window: {
      SyllabusHelper,
      ACADEMIC_CONTEXT: null
    },
    escapeHtml: (s) => String(s || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;'),
    escapeJs: (s) => String(s || '').replace(/\\/g, '\\\\').replace(/'/g, "\\'")
  };
  vm.createContext(sandbox);
  vm.runInContext(
    `${snippet}\nvar __testState = { setData(l, a) { SYLLABUS_DATA = l; APP_SYLLABUS_DATA = a; }, getCourses() { return ALL_COURSES; } };`,
    sandbox,
    { filename: 'library-syllabus-modal-slice.js' }
  );

  sandbox.__testState.setData(legacyData, appData);
  sandbox.syncCustomCourses();
  const courses = sandbox.__testState.getCourses();

  // 1. Subject view for CIT111 (comma spacing mismatch in legacy)
  const cit111 = courses.find(c => c.code === 'CIT111');
  await sandbox.openLibrarySyllabusModal(cit111, null);
  assert.equal(elements.syllabusPopupOverlay.classList.contains('open'), true);
  assert.equal(elements.syllabusPopupFullBtn.style.display, 'none');
  assert.equal(elements.syllabusPopupTitle.textContent, 'Computer Programming, I (C)');
  assert.match(elements.syllabusPopupBody.innerHTML, /Unit 1/);
  assert.match(elements.syllabusPopupBody.innerHTML, /References|Textbooks/);
  assert.doesNotMatch(elements.syllabusPopupMetaRow.innerHTML, /Hrs\s+Hrs|Credits\s+Credits/i);

  // 2. Elective view (shared ELE code, totalHours already includes "hrs")
  const iotCourse = courses.find(c => /IOT and Smart Technologies/i.test(c.title));
  assert.ok(iotCourse, 'Expected IOT and Smart Technologies from app electives to be merged into ALL_COURSES');
  await sandbox.openLibrarySyllabusModal(iotCourse, null);
  assert.equal(elements.syllabusPopupTitle.textContent, 'IOT and Smart Technologies');
  assert.match(elements.syllabusPopupMetaRow.innerHTML, /3 Credits/);
  assert.match(elements.syllabusPopupMetaRow.innerHTML, /45 hrs/);
  assert.doesNotMatch(elements.syllabusPopupMetaRow.innerHTML, /45 hrs Hrs/i);

  // 3. Chapter-only view for CIT123 Unit 4 (filters strictly to Unit 4, hides objectives/other units)
  const cit123 = courses.find(c => c.code === 'CIT123');
  const cit123App = SyllabusHelper.findAppCourse(appData, cit123);
  const unit4 = cit123App.units.find(u => u.unitNumber === 4);
  await sandbox.openLibrarySyllabusModal(cit123, 4);
  assert.equal(elements.syllabusPopupFullBtn.style.display, 'inline-flex');
  assert.equal(elements.syllabusPopupTitle.textContent, `Unit 4: ${unit4.title}`);
  assert.match(elements.syllabusPopupBody.innerHTML, /Unit 4/);
  assert.equal(elements.syllabusPopupBody.innerHTML.includes('Unit 1</span>'), false);
  assert.equal(elements.syllabusPopupBody.innerHTML.includes('Course Objectives'), false);
  assert.equal(elements.syllabusPopupBody.innerHTML.includes('Textbooks'), false);

  // 4. Switch from chapter view to full subject inside popup
  sandbox.switchSyllabusPopupToFullSubject();
  assert.equal(elements.syllabusPopupFullBtn.style.display, 'none');
  assert.equal(elements.syllabusPopupTitle.textContent, cit123App.title);
  assert.match(elements.syllabusPopupBody.innerHTML, /Unit 1/);
  assert.match(elements.syllabusPopupBody.innerHTML, /Unit 4/);

  // 5. Lab mode popup & switching back to Full Subject (e.g. ELX111)
  const elx111 = courses.find(c => c.code === 'ELX111');
  await sandbox.openLibrarySyllabusModal(elx111, null, 'Lab / Practical Work', 'lab');
  assert.equal(elements.syllabusPopupFullBtn.style.display, 'inline-flex');
  assert.equal(elements.syllabusPopupTitle.textContent, 'Lab / Practical Work');
  assert.match(elements.syllabusPopupBody.innerHTML, /Laboratory Work/);
  sandbox.switchSyllabusPopupToFullSubject();
  assert.equal(elements.syllabusPopupFullBtn.style.display, 'none');
  assert.equal(elements.syllabusPopupTitle.textContent, 'Basic Electronics');

  // 6. Teacher-renamed subject still displays canonical mobile app syllabus
  await sandbox.openLibrarySyllabusModal({
    code: 'CIT112',
    title: 'Custom Teacher Title <script>alert(1)</script>',
    originalTitle: 'Custom Teacher Title <script>alert(1)</script>'
  }, null);
  assert.equal(elements.syllabusPopupTitle.textContent, 'Basics of IT');
  assert.equal(elements.syllabusPopupBody.innerHTML.includes('<script>alert(1)</script>'), false);

  // 7. Escape key / close restores scroll when drawer is closed, preserves lock if drawer is open
  elements.drawerOverlay.classList.add('open');
  sandbox.closeLibrarySyllabusModal();
  assert.equal(elements.syllabusPopupOverlay.classList.contains('open'), false);
  assert.equal(sandbox.document.body.style.overflow, 'hidden');

  await sandbox.openLibrarySyllabusModal(cit111, null);
  elements.drawerOverlay.classList.remove('open');
  sandbox.closeLibrarySyllabusModal();
  assert.equal(sandbox.document.body.style.overflow, '');

  // 8. Custom course without app syllabus gets no chapter "View Syllabus" button
  assert.equal(
    sandbox.renderViewSyllabusChapterBtnHtml(
      { title: 'Random Custom <script>alert(1)</script>', code: 'COURSE', isCustom: true },
      1,
      'Unit 1: Custom'
    ),
    ''
  );
});
