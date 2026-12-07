'use strict';

const os = require('os');
const path = require('path');
const fs = require('fs');
const http = require('http');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
const { chromium } = require('playwright');

const testDbPath = path.join(os.tmpdir(), `library_browser_e2e_${Date.now()}_${Math.random().toString(36).slice(2)}.db`);
process.env.NODE_ENV = 'test';
process.env.DB_PATH = testDbPath;
process.env.TEACHER_ONBOARDING_ENABLED = 'false';

const app = require('../server');
const db = require('../db');
const { ensureTeacherSchema, seedCanonicalSubjects } = require('../lib/teacher-service');
const { ensureSyllabusProgressSchema } = require('../lib/syllabus-progress');

(async () => {
  await db.initSchema();
  await ensureTeacherSchema({ exec: db.exec, isPostgres: db.isPostgres });
  await seedCanonicalSubjects(db);
  await ensureSyllabusProgressSchema({ exec: db.exec, isPostgres: db.isPostgres });

  const teacherPass = 'TeachBrowser123!';
  const studentPass = 'StudBrowser123!';

  await db.run(
    `INSERT INTO students (studentId, name, email, username, role, passwordHash, semester, department, account_status)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    'browser_teacher_1', 'Sau Gat', 'browser_teacher@gandaki.edu.np', 'browser_teacher', 'teacher', bcrypt.hashSync(teacherPass, 10), null, 'BIT', 'active'
  );
  await db.run(
    `INSERT INTO teachers (id, user_id, designation, status) VALUES (?, ?, ?, ?)`,
    'T_BROWSER_1', 'browser_teacher_1', 'Associate Professor', 'active'
  );
  const sem3Cohort = await db.get(`SELECT id FROM cohorts WHERE current_semester = 3 LIMIT 1`);
  const cohortId = sem3Cohort ? sem3Cohort.id : null;
  await db.run(
    `INSERT INTO students (studentId, name, email, username, role, passwordHash, semester, cohort_id, department, account_status)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    'browser_student_1', 'Browser Student', 'browser_student@gandaki.edu.np', 'browser_student', 'student', bcrypt.hashSync(studentPass, 10), 'Semester 3', cohortId, 'BIT', 'active'
  );

  // Assign Software Engineering (CIT212) to browser_teacher_1
  let cit212 = await db.get(`SELECT id FROM subjects WHERE UPPER(code) = 'CIT212'`);
  if (!cit212) {
    await db.run(
      `INSERT INTO subjects (id, code, name, semester, department, credit_hours) VALUES (?, ?, ?, ?, ?, ?)`,
      'CIT212', 'CIT212', 'Software Engineering', 3, 'BIT', 3
    );
    cit212 = { id: 'CIT212' };
  }
  await db.run(
    `INSERT INTO teacher_subjects (id, teacher_id, subject_id) VALUES (?, ?, ?)`,
    'ts_browser_1', 'T_BROWSER_1', cit212.id
  );

  // Insert 2 files in Unit 2: Agile Software Development
  const now = new Date().toISOString();
  await db.run(
    `INSERT INTO files (storedName, originalName, title, subject, chapter, semester, uploadedBy, sizeBytes, uploadedAt, semester_no, audience_scope)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    'agile-1.pdf', '02. Agile Software Development 1.0 (1).pdf', '02. Agile Software Development 1.0 (1)',
    'Software Engineering', 'Unit 2: Agile Software Development', 'Semester 3', 'browser_teacher_1', 1024, now, 3, 'all_students'
  );
  await db.run(
    `INSERT INTO files (storedName, originalName, title, subject, chapter, semester, uploadedBy, sizeBytes, uploadedAt, semester_no, audience_scope)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    'agile-2.pdf', 'Scrum Extra Notes.pdf', 'Scrum Extra Notes',
    'Software Engineering', 'Unit 2: Agile Software Development', 'Semester 3', 'browser_teacher_1', 2048, now, 3, 'all_students'
  );

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  const browser = await chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL || 'chrome' });

  const loginPage = async (context, identifier, password) => {
    const page = await context.newPage();
    page.on('pageerror', err => { throw new Error(`Page error: ${err.message}`); });
    await page.goto(`${baseUrl}/login.html`, { waitUntil: 'domcontentloaded' });
    const loginRes = await page.evaluate(async ({ identifier, password }) => {
      const r = await fetch('/api/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ studentId: identifier, password })
      });
      return { ok: r.ok, status: r.status };
    }, { identifier, password });
    assert.equal(loginRes.ok, true, `Login failed for ${identifier}: ${loginRes.status}`);
    await page.goto(`${baseUrl}/library.html`, { waitUntil: 'domcontentloaded' });
    await page.locator('.course-card-minimal').first().waitFor({ timeout: 10000 });
    return page;
  };

  try {
    // === 1. STUDENT FLOW ===
    const studentCtx = await browser.newContext({ viewport: { width: 1280, height: 860 } });
    const studentPage = await loginPage(studentCtx, 'browser_student_1', studentPass);

    await studentPage.locator('.course-card-minimal', { hasText: 'Software Engineering' }).click();
    await studentPage.locator('#drawerOverlay.open').waitFor();
    const unit2RowStudent = studentPage.locator('.clean-unit-row', { hasText: 'Unit 2: Agile Software Development' });
    await unit2RowStudent.waitFor();
    if (!(await unit2RowStudent.evaluate(el => el.classList.contains('open')))) {
      await unit2RowStudent.locator('.clean-unit-head').click();
    }

    const studentFileRow = unit2RowStudent.locator('.clean-file-item').first();
    await studentFileRow.waitFor();
    assert.equal(await studentFileRow.locator('.btn-note-view').count(), 1, 'Student must see View button');
    assert.equal(await studentFileRow.locator('.btn-file-get').count(), 0, 'Student must NOT see Get button');
    assert.equal(await studentFileRow.locator('.file-menu-wrap').count(), 0, 'Student must NOT see 3-dot menu');
    assert.equal(await studentFileRow.locator('.btn-file-rename').count(), 0);
    assert.equal(await studentFileRow.locator('.btn-file-delete').count(), 0);

    // Student opens View Syllabus for Unit 2
    await unit2RowStudent.locator('.view-syllabus-pill-btn').click();
    await studentPage.locator('#syllabusPopupOverlay.open').waitFor();
    const sylTitleStudent = await studentPage.locator('#syllabusPopupTitle').innerText();
    assert.match(sylTitleStudent, /Unit 2: Agile Software Development/);
    assert.match(await studentPage.locator('#syllabusPopupBody').innerText(), /Revision Progress/);
    assert.match(await studentPage.locator('#syllabusPopupBody').innerText(), /0 \/ 5 topics finished \(0%\)/);

    // Student checks 2.1 and 2.4 for revision
    await studentPage.locator('.syl-popup-topic-item', { hasText: '2.1 Agile methods' }).click();
    await studentPage.waitForFunction(() => document.querySelector('.syl-progress-summary-count')?.textContent?.includes('1 / 5'));
    await studentPage.locator('.syl-popup-topic-item', { hasText: '2.4 Scrum methodology' }).click();
    await studentPage.waitForFunction(() => document.querySelector('.syl-progress-summary-count')?.textContent?.includes('2 / 5'));

    // Reload and confirm student's revision ticks persisted in DB
    await studentPage.reload();
    await studentPage.locator('.clean-unit-row', { hasText: 'Unit 2: Agile Software Development' }).locator('.view-syllabus-pill-btn').click();
    await studentPage.locator('#syllabusPopupOverlay.open').waitFor();
    await studentPage.waitForFunction(() => document.querySelector('.syl-progress-summary-count')?.textContent?.includes('2 / 5'));
    await studentCtx.close();

    // === 2. TEACHER FLOW ===
    const teacherCtx = await browser.newContext({ viewport: { width: 1280, height: 860 } });
    const teacherPage = await loginPage(teacherCtx, 'browser_teacher_1', teacherPass);

    await teacherPage.locator('.course-card-minimal', { hasText: 'Software Engineering' }).click();
    await teacherPage.locator('#drawerOverlay.open').waitFor();
    const unit2RowTeacher = teacherPage.locator('.clean-unit-row', { hasText: 'Unit 2: Agile Software Development' });
    await unit2RowTeacher.waitFor();
    if (!(await unit2RowTeacher.evaluate(el => el.classList.contains('open')))) {
      await unit2RowTeacher.locator('.clean-unit-head').click();
    }

    const teacherFileRow = unit2RowTeacher.locator('.clean-file-item').first();
    await teacherFileRow.waitFor();
    assert.equal(await teacherFileRow.locator('.btn-note-view').count(), 1, 'Teacher must see View button');
    assert.equal(await teacherFileRow.locator('.btn-file-get').count(), 0, 'Teacher must NOT see Get button');
    assert.equal(await teacherFileRow.locator('.btn-file-rename').count(), 0, 'Teacher must NOT see standalone Rename button');
    assert.equal(await teacherFileRow.locator('.btn-file-delete').count(), 0, 'Teacher must NOT see standalone Delete button');
    assert.equal(await teacherFileRow.locator('.file-menu-trigger').count(), 1, 'Teacher must see 3-dot trigger button');

    // Click 3-dot menu and verify options appear cleanly without clipping
    await teacherFileRow.locator('.file-menu-trigger').click();
    const dropdown = teacherFileRow.locator('.file-dropdown-menu');
    assert.equal(await dropdown.isVisible(), true, '3-dot dropdown must become visible');
    const dropdownBox = await dropdown.boundingBox();
    assert.ok(dropdownBox && dropdownBox.width > 120 && dropdownBox.height > 80, `Dropdown bounding box valid: ${JSON.stringify(dropdownBox)}`);
    assert.match(await dropdown.innerText(), /Open in New Tab/);
    assert.match(await dropdown.innerText(), /Rename/);
    assert.match(await dropdown.innerText(), /Delete/);

    // Verify Rename inside 3-dot menu opens the custom prompt modal
    await dropdown.locator('.file-dropdown-item', { hasText: 'Rename' }).click();
    await teacherPage.locator('#customPromptOverlay.open').waitFor();
    await teacherPage.locator('#customPromptInput').fill('02. Agile Software Development Renamed');
    await teacherPage.locator('#customPromptSubmitBtn').click();
    await teacherPage.waitForFunction(() => document.body.innerText.includes('02. Agile Software Development Renamed'));

    // Teacher opens View Syllabus -> Teaching Progress is 0/5 (isolated from student!)
    const unit2AfterRename = teacherPage.locator('.clean-unit-row', { hasText: 'Unit 2: Agile Software Development' });
    await unit2AfterRename.locator('.view-syllabus-pill-btn').click();
    await teacherPage.locator('#syllabusPopupOverlay.open').waitFor();
    assert.match(await teacherPage.locator('#syllabusPopupBody').innerText(), /Teaching Progress/);
    assert.match(await teacherPage.locator('#syllabusPopupBody').innerText(), /0 \/ 5 topics finished \(0%\)/);

    // Teacher clicks "Mark all" on Unit 2 -> 5/5 finished
    await teacherPage.locator('.syl-unit-mark-btn').click();
    await teacherPage.waitForFunction(() => document.querySelector('.syl-progress-summary-count')?.textContent?.includes('5 / 5'));

    // === 3. DARK MODE CONTRAST, FULL-SUBJECT SCROLL & ANTI-FLICKER ===
    // Switch to dark mode dynamically and open Full Subject syllabus
    await teacherPage.evaluate(() => {
      document.documentElement.setAttribute('data-theme', 'dark');
      document.body.classList.add('dark-mode');
      try { localStorage.setItem('theme', 'dark'); } catch (_) {}
    });
    await teacherPage.locator('#syllabusPopupFullBtn').click();
    await teacherPage.waitForFunction(() => document.querySelectorAll('.syl-popup-section-card').length >= 6);

    const darkMetrics = await teacherPage.evaluate(() => {
      const card = document.querySelector('.syllabus-popup-card');
      const pill = document.querySelector('.syl-unit-progress-pill.all-done');
      const bodyEl = document.getElementById('syllabusPopupBody');
      if (bodyEl) bodyEl.scrollTop = bodyEl.scrollHeight;
      const pillStyle = pill ? getComputedStyle(pill) : null;
      const cardStyle = card ? getComputedStyle(card) : null;
      const cards = Array.from(document.querySelectorAll('.syl-popup-section-card'));
      const lastCardRect = cards.length ? cards[cards.length - 1].getBoundingClientRect() : null;
      const bodyRect = bodyEl ? bodyEl.getBoundingClientRect() : null;
      const cardRect = card ? card.getBoundingClientRect() : null;
      const completedLabel = document.querySelector('.syl-popup-topic-item.completed .syl-topic-label-text');
      const completedStyle = completedLabel ? getComputedStyle(completedLabel) : null;
      const bodyText = bodyEl ? bodyEl.innerText : '';
      return {
        pillText: pill ? pill.textContent.trim() : null,
        pillColor: pillStyle ? pillStyle.color : null,
        pillBg: pillStyle ? pillStyle.backgroundColor : null,
        cardTransform: cardStyle ? cardStyle.transform : null,
        cardWidthRatio: cardRect ? cardRect.width / window.innerWidth : 0,
        cardHeightRatio: cardRect ? cardRect.height / window.innerHeight : 0,
        completedTextDecoration: completedStyle ? (completedStyle.textDecorationLine || completedStyle.textDecoration) : null,
        hasIntroCards: /Course Description|Course Objectives|Course Outcomes/.test(bodyText),
        editPencilCount: document.querySelectorAll('.syl-topic-edit-btn').length,
        lastCardVisibleInsideBody: Boolean(lastCardRect && bodyRect && lastCardRect.top < bodyRect.bottom && lastCardRect.bottom > bodyRect.top)
      };
    });
    assert.equal(darkMetrics.pillText, '5/5');
    assert.notEqual(darkMetrics.pillColor, darkMetrics.pillBg, 'Dark-mode all-done pill text must contrast with background');
    assert.equal(darkMetrics.pillBg, 'rgb(244, 244, 245)');
    assert.equal(darkMetrics.pillColor, 'rgb(9, 9, 11)');
    assert.equal(darkMetrics.cardTransform, 'none', 'Open syllabus popup card should not hold a transform layer');
    assert.ok(darkMetrics.cardWidthRatio >= 0.78 && darkMetrics.cardWidthRatio <= 0.85, `Popup width should be ~80% of screen, got ${darkMetrics.cardWidthRatio}`);
    assert.ok(darkMetrics.cardHeightRatio >= 0.78 && darkMetrics.cardHeightRatio <= 0.86, `Popup height should be ~80% of screen, got ${darkMetrics.cardHeightRatio}`);
    assert.equal(darkMetrics.completedTextDecoration, 'none', 'Selected topics must NOT have line-through text decoration');
    assert.equal(darkMetrics.hasIntroCards, false, 'Course Description / Objectives / Outcomes cards must be hidden');
    assert.equal(darkMetrics.editPencilCount, 0, 'Pencil edit button must be removed');
    assert.equal(darkMetrics.lastCardVisibleInsideBody, true, 'Scrolled bottom card must render cleanly inside popup body');

    // Clear Unit 2, then rapid-click 3 checkboxes back-to-back in-place with zero childList DOM rebuilds or flickers
    const unit2CardInFull = teacherPage.locator('.syl-popup-section-card', { hasText: 'Agile Software Development' });
    await unit2CardInFull.locator('.syl-unit-mark-btn').click();
    await teacherPage.waitForFunction(() => {
      const card = Array.from(document.querySelectorAll('.syl-popup-section-card')).find(c => c.textContent.includes('Agile Software Development'));
      return card && card.querySelector('.syl-unit-progress-pill')?.textContent?.trim() === '0/5';
    });

    await teacherPage.evaluate(() => {
      window.__sylBodyRebuilds = 0;
      const bodyEl = document.getElementById('syllabusPopupBody');
      const obs = new MutationObserver((mutations) => {
        if (mutations.some(m => m.type === 'childList' && m.addedNodes.length > 0)) {
          window.__sylBodyRebuilds += 1;
        }
      });
      obs.observe(bodyEl, { childList: true });
      window.__sylObs = obs;
    });

    const unit2CheckItems = unit2CardInFull.locator('.syl-popup-topic-item');
    await unit2CheckItems.nth(0).click();
    await unit2CheckItems.nth(1).click();
    await unit2CheckItems.nth(2).click();
    await unit2CheckItems.nth(1).click(); // toggle #2 back off immediately

    const rapidState = await teacherPage.evaluate(() => {
      if (window.__sylObs) window.__sylObs.disconnect();
      const card = Array.from(document.querySelectorAll('.syl-popup-section-card')).find(c => c.textContent.includes('Agile Software Development'));
      const inputs = Array.from(card.querySelectorAll('.syl-topic-checkbox-input'));
      return {
        rebuilds: window.__sylBodyRebuilds,
        checkedFlags: inputs.slice(0, 3).map(i => i.checked),
        pill: card.querySelector('.syl-unit-progress-pill')?.textContent?.trim()
      };
    });
    assert.equal(rapidState.rebuilds, 0, 'Rapid topic clicks must update in-place without tearing down #syllabusPopupBody');
    assert.deepStrictEqual(rapidState.checkedFlags, [true, false, true], 'Rapid ticks must update optimistically at 0ms without reverting');
    assert.equal(rapidState.pill, '2/5');

    // === 4. PER-USER DOUBLE-TAP/CLICK EDIT EXISTING & ADD CUSTOM TOPIC IN UI (NO EDITED/ADDED TAGS) ===
    // Teacher double-clicks topic 0 in Unit 2 to edit
    await unit2CardInFull.locator('.syl-popup-topic-line').first().dblclick();
    await unit2CardInFull.locator('.syl-topic-edit-input').fill('2.1 Agile & Extreme Programming');
    await unit2CardInFull.locator('.syl-topic-inline-btn.primary', { hasText: 'Save' }).click();
    await teacherPage.waitForFunction(() => document.body.innerText.includes('2.1 Agile & Extreme Programming'));

    // Teacher adds a custom topic to Unit 2 and checks it
    await unit2CardInFull.locator('.syl-add-topic-trigger').click();
    await unit2CardInFull.locator('.syl-topic-add-input').fill('Extra Kanban Velocity Lab');
    await unit2CardInFull.locator('.syl-topic-inline-btn.primary', { hasText: 'Add' }).click();
    await teacherPage.waitForFunction(() => document.body.innerText.includes('Extra Kanban Velocity Lab'));
    await unit2CardInFull.locator('.syl-popup-topic-item', { hasText: 'Extra Kanban Velocity Lab' }).click();
    await teacherPage.waitForFunction(() => {
      const card = Array.from(document.querySelectorAll('.syl-popup-section-card')).find(c => c.textContent.includes('Agile Software Development'));
      return card && card.querySelector('.syl-unit-progress-pill')?.textContent?.trim() === '3/6';
    });
    assert.equal(await unit2CardInFull.locator('.syl-topic-custom-tag').count(), 0, 'Must NOT render Edited/Added badge next to topics');
    assert.ok(await unit2CardInFull.locator('.syl-topic-drag-handle').count() >= 6, 'Topics with >1 item should render drag handles');

    // Drag the custom topic ('Extra Kanban Velocity Lab' at bottom) up above the first topic
    await unit2CardInFull.locator('.syl-popup-topic-line').last().scrollIntoViewIfNeeded();
    await unit2CardInFull.locator('.syl-popup-topic-line').first().scrollIntoViewIfNeeded();
    const lastHandleBox = await unit2CardInFull.locator('.syl-topic-drag-handle').last().boundingBox();
    const firstRowBox = await unit2CardInFull.locator('.syl-popup-topic-line').first().boundingBox();
    assert.ok(lastHandleBox && firstRowBox, 'Drag handle & target row bounding boxes must exist');

    const reorderRespPromise = teacherPage.waitForResponse(
      r => r.url().includes('/api/library/syllabus-topics/reorder') && r.request().method() === 'POST'
    );
    await teacherPage.mouse.move(lastHandleBox.x + lastHandleBox.width / 2, lastHandleBox.y + lastHandleBox.height / 2);
    await teacherPage.mouse.down();
    await teacherPage.mouse.move(lastHandleBox.x + lastHandleBox.width / 2, firstRowBox.y - 4, { steps: 14 });
    await teacherPage.mouse.up();
    const reorderResp = await reorderRespPromise;
    assert.equal(reorderResp.status(), 200, 'Reordering topics should persist via POST /api/library/syllabus-topics/reorder');
    const firstTopicAfterDrag = await unit2CardInFull.locator('.syl-popup-topic-line .syl-topic-label-text').first().innerText();
    assert.equal(firstTopicAfterDrag.trim(), 'Extra Kanban Velocity Lab', 'Dragged topic should move to first position');

    // Reload as teacher & verify custom/edited topic, dragged order, and checked state all persisted + mobile viewport check
    await teacherPage.setViewportSize({ width: 390, height: 844 });
    await teacherPage.reload();
    const unit2Mobile = teacherPage.locator('.clean-unit-row', { hasText: 'Unit 2: Agile Software Development' });
    await unit2Mobile.waitFor();
    if (!(await unit2Mobile.evaluate(el => el.classList.contains('open')))) {
      await unit2Mobile.locator('.clean-unit-head').click();
    }
    await unit2Mobile.locator('.view-syllabus-pill-btn').click();
    await teacherPage.locator('#syllabusPopupOverlay.open').waitFor();
    await teacherPage.waitForFunction(() =>
      document.body.innerText.includes('2.1 Agile & Extreme Programming') &&
      document.body.innerText.includes('Extra Kanban Velocity Lab') &&
      document.querySelector('.syl-unit-progress-pill')?.textContent?.trim() === '3/6' &&
      document.querySelector('.syl-popup-topic-line .syl-topic-label-text')?.textContent?.trim() === 'Extra Kanban Velocity Lab'
    );
    await teacherPage.locator('#syllabusPopupCloseBtn').click();

    const mobileRow = unit2Mobile.locator('.clean-file-item').first();
    await mobileRow.locator('.file-menu-trigger').click();
    assert.equal(await mobileRow.locator('.file-dropdown-menu').isVisible(), true, 'Mobile 3-dot dropdown must not be clipped');
    await teacherCtx.close();

    // Verify Student STILL does NOT see Teacher's topic edit or custom added topic
    const studentVerifyCtx = await browser.newContext({ viewport: { width: 1280, height: 860 } });
    const studentVerifyPage = await loginPage(studentVerifyCtx, 'browser_student_1', studentPass);
    await studentVerifyPage.locator('.course-card-minimal', { hasText: 'Software Engineering' }).click();
    await studentVerifyPage.locator('#drawerOverlay.open').waitFor();
    const unit2VerifyStudent = studentVerifyPage.locator('.clean-unit-row', { hasText: 'Unit 2: Agile Software Development' });
    if (!(await unit2VerifyStudent.evaluate(el => el.classList.contains('open')))) {
      await unit2VerifyStudent.locator('.clean-unit-head').click();
    }
    await unit2VerifyStudent.locator('.view-syllabus-pill-btn').click();
    await studentVerifyPage.locator('#syllabusPopupOverlay.open').waitFor();
    await studentVerifyPage.waitForFunction(() => document.querySelector('.syl-progress-summary-count')?.textContent?.includes('2 / 5'));
    const studentBodyText = await studentVerifyPage.locator('#syllabusPopupBody').innerText();
    assert.match(studentBodyText, /2\.1 Agile methods/);
    assert.equal(studentBodyText.includes('Extra Kanban Velocity Lab'), false, 'Teacher custom topic must remain invisible to students');
    assert.equal(studentBodyText.includes('2.1 Agile & Extreme Programming'), false, 'Teacher topic edit must remain invisible to students');
    await studentVerifyPage.locator('#syllabusPopupCloseBtn').click();
    await studentVerifyPage.locator('#drawerClose').click();

    // === 5. +2 HEADER LINK & FULL +2 LIBRARY WORKFLOW ===
    // Teacher navigates via "+2" header link from library.html
    const plus2TeacherCtx = await browser.newContext({ viewport: { width: 1280, height: 860 } });
    const plus2TeacherPage = await loginPage(plus2TeacherCtx, 'browser_teacher_1', teacherPass);
    const plus2NavLink = plus2TeacherPage.locator('.dash-header-nav a[href*="plus2"]');
    assert.equal(await plus2NavLink.count(), 1, 'Header must contain +2 navigation link');
    await plus2NavLink.click();
    await plus2TeacherPage.waitForURL(/plus2\.html/i);
    await plus2TeacherPage.waitForFunction(() => document.getElementById('libSectionHeader')?.textContent?.trim() === '+2 Library');
    assert.equal(await plus2TeacherPage.locator('#uploadNotesBtn').isVisible(), true, 'Teacher must see Upload Notes CTA on +2 page');

    // Verify 3 courses: Physics (25 Chapters), Chemistry (21 Chapters), Mathematics (19 Chapters)
    const p2CardsText = await plus2TeacherPage.locator('#courseGrid').innerText();
    assert.match(p2CardsText, /Physics[\s\S]*25 Chapters/);
    assert.match(p2CardsText, /Chemistry[\s\S]*21 Chapters/);
    assert.match(p2CardsText, /Mathematics[\s\S]*19 Chapters/);

    // Open Mathematics drawer and check 6 unit headings + 19 chapters
    await plus2TeacherPage.locator('.course-card-minimal', { hasText: 'Mathematics' }).click();
    await plus2TeacherPage.locator('#drawerOverlay.open').waitFor();
    await plus2TeacherPage.locator('.clean-unit-row').first().waitFor();
    assert.equal(await plus2TeacherPage.locator('.plus2-unit-group-label').count(), 6, 'Mathematics must render all 6 unit sections');
    assert.equal(await plus2TeacherPage.locator('.clean-unit-row').count(), 19, 'Mathematics must render all 19 chapters');
    assert.match(await plus2TeacherPage.locator('#drawerBody').innerText(), /Chapter 19: Dynamics: Newton's Laws of Motion and Projectile/);
    await plus2TeacherPage.locator('#drawerClose').click();

    // Open Chemistry drawer, verify updated chapter titles and Che. 202 syllabus details
    await plus2TeacherPage.locator('.course-card-minimal', { hasText: 'Chemistry' }).click();
    await plus2TeacherPage.locator('#drawerOverlay.open').waitFor();
    assert.equal(await plus2TeacherPage.locator('.clean-unit-row').count(), 21, 'Chemistry must render all 21 chapters');
    const chmCh2Row = plus2TeacherPage.locator('.clean-unit-row', { hasText: 'Chapter 2: Ionic Equilibrium: Introduction to Acids and Bases' });
    await chmCh2Row.locator('.view-syllabus-pill-btn').click();
    await plus2TeacherPage.locator('#syllabusPopupOverlay.open').waitFor();
    const chmSylText = await plus2TeacherPage.locator('#syllabusPopupBody').innerText();
    assert.match(chmSylText, /10 TH/);
    assert.match(chmSylText, /2\.17\.3 Salts of weak base and strong acid/);
    await plus2TeacherPage.locator('#syllabusPopupCloseBtn').click();
    await plus2TeacherPage.locator('#drawerClose').click();

    // Open Physics drawer, verify detailed syllabus on Chapter 1, and upload a PDF note directly into Chapter 3: Fluid Statics
    await plus2TeacherPage.locator('.course-card-minimal', { hasText: 'Physics' }).click();
    await plus2TeacherPage.locator('#drawerOverlay.open').waitFor();
    assert.equal(await plus2TeacherPage.locator('.clean-unit-row').count(), 25, 'Physics must render all 25 chapters');
    const ch1Row = plus2TeacherPage.locator('.clean-unit-row', { hasText: 'Chapter 1: Rotational Dynamics' });
    await ch1Row.locator('.view-syllabus-pill-btn').click();
    await plus2TeacherPage.locator('#syllabusPopupOverlay.open').waitFor();
    const phySylText = await plus2TeacherPage.locator('#syllabusPopupBody').innerText();
    assert.match(phySylText, /7 Hours/);
    assert.match(phySylText, /1\.1 Equation of angular motion/);
    await plus2TeacherPage.locator('#syllabusPopupCloseBtn').click();

    const ch3Row = plus2TeacherPage.locator('.clean-unit-row', { hasText: 'Chapter 3: Fluid Statics' });
    await ch3Row.locator('.clean-unit-head').click();
    const tmpPdf = path.join(os.tmpdir(), `fluid_${Date.now()}.pdf`);
    fs.writeFileSync(tmpPdf, '%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n');
    try {
      const fileChooserPromise = plus2TeacherPage.waitForEvent('filechooser');
      await ch3Row.locator('.chapter-quick-upload-btn').click();
      const chooser = await fileChooserPromise;
      await chooser.setFiles(tmpPdf);
      await ch3Row.locator('.clean-file-item').first().waitFor({ timeout: 10000 });
    } finally {
      try { fs.unlinkSync(tmpPdf); } catch (_) {}
    }

    // Student opens +2 via header link -> sees Physics note (only View, no Get/Rename/Delete) & does NOT see +2 on BIT Library
    await studentVerifyPage.locator('.dash-header-nav a[href*="plus2"]').click();
    await studentVerifyPage.waitForURL(/plus2\.html/i);
    await studentVerifyPage.locator('.course-card-minimal', { hasText: 'Physics' }).click();
    await studentVerifyPage.locator('#drawerOverlay.open').waitFor();
    const stuCh3 = studentVerifyPage.locator('.clean-unit-row', { hasText: 'Chapter 3: Fluid Statics' });
    await stuCh3.waitFor();
    if (!(await stuCh3.evaluate(el => el.classList.contains('open')))) {
      await stuCh3.locator('.clean-unit-head').click();
    }
    const stuCh3Note = stuCh3.locator('.clean-file-item').first();
    await stuCh3Note.waitFor();
    assert.equal(await stuCh3Note.locator('.btn-note-view').count(), 1, 'Student sees View on +2 note');
    assert.equal(await stuCh3Note.locator('.btn-file-get').count(), 0, 'Student must NOT see Get on +2 note');
    assert.equal(await stuCh3Note.locator('.file-menu-wrap').count(), 0, 'Student must NOT see 3-dot menu on +2 note');

    await plus2TeacherCtx.close();
    await studentVerifyCtx.close();

    console.log('ALL PLAYWRIGHT LIBRARY UI E2E CHECKS PASSED!');
  } finally {
    await browser.close();
    await new Promise((resolve) => server.close(resolve));
    await db.close();
    try { fs.unlinkSync(testDbPath); } catch (_) {}
  }
})();
