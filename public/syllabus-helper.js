/**
 * Semester Library — Syllabus & Curriculum Extraction Helper
 * Extracts Semesters, Subjects, and Chapters/Units from syllabus-data.json
 */
(function(window) {
  let _syllabusCache = null;
  let _appSyllabusCache = null;
  let _plus2SyllabusCache = null;

  async function loadPlus2SyllabusData(onUpdate) {
    if (window.SWR && typeof window.SWR.get === 'function') {
      try {
        const res = await window.SWR.get('/plus2-syllabus-data.json', {
          ttl: 24 * 60 * 60 * 1000,
          userScoped: false,
          fetcher: async () => {
            const r = await fetch('/plus2-syllabus-data.json');
            if (!r.ok) throw new Error('Failed to load plus2-syllabus-data.json');
            return r.json();
          },
          onData: (data, meta) => {
            if (data) _plus2SyllabusCache = data;
            if (meta && meta.source === 'network' && meta.changed && typeof onUpdate === 'function') {
              onUpdate(data);
            }
          }
        });
        if (res && res.data) {
          _plus2SyllabusCache = res.data;
          return _plus2SyllabusCache;
        }
      } catch (err) {
        if (_plus2SyllabusCache) return _plus2SyllabusCache;
      }
    }
    if (_plus2SyllabusCache) return _plus2SyllabusCache;
    try {
      const res = await fetch('/plus2-syllabus-data.json');
      if (!res.ok) throw new Error('Failed to load plus2-syllabus-data.json');
      _plus2SyllabusCache = await res.json();
      return _plus2SyllabusCache;
    } catch (err) {
      console.error('Error loading +2 syllabus data:', err);
      return { semesters: [], appData: { semesters: [], electives: [] } };
    }
  }

  async function loadSyllabusData(onUpdate) {
    if (window.SWR && typeof window.SWR.get === 'function') {
      try {
        const res = await window.SWR.get('/syllabus-data.json', {
          ttl: 24 * 60 * 60 * 1000,
          userScoped: false,
          fetcher: async () => {
            const r = await fetch('/syllabus-data.json');
            if (!r.ok) throw new Error('Failed to load syllabus-data.json');
            return r.json();
          },
          onData: (data, meta) => {
            if (data) _syllabusCache = data;
            if (meta && meta.source === 'network' && meta.changed && typeof onUpdate === 'function') {
              onUpdate(data);
            }
          }
        });
        if (res && res.data) {
          _syllabusCache = res.data;
          return _syllabusCache;
        }
      } catch (err) {
        if (_syllabusCache) return _syllabusCache;
      }
    }
    if (_syllabusCache) return _syllabusCache;
    try {
      const res = await fetch('/syllabus-data.json');
      if (!res.ok) throw new Error('Failed to load syllabus-data.json');
      _syllabusCache = await res.json();
      return _syllabusCache;
    } catch (err) {
      console.error('Error loading syllabus data:', err);
      return { semesters: [], electives: [], clusters: [] };
    }
  }

  async function loadAppSyllabusData(onUpdate) {
    if (window.SWR && typeof window.SWR.get === 'function') {
      try {
        const res = await window.SWR.get('/syllabus-app-data.json', {
          ttl: 24 * 60 * 60 * 1000,
          userScoped: false,
          fetcher: async () => {
            const r = await fetch('/syllabus-app-data.json');
            if (!r.ok) throw new Error('Failed to load syllabus-app-data.json');
            return r.json();
          },
          onData: (data, meta) => {
            if (data) _appSyllabusCache = data;
            if (meta && meta.source === 'network' && meta.changed && typeof onUpdate === 'function') {
              onUpdate(data);
            }
          }
        });
        if (res && res.data) {
          _appSyllabusCache = res.data;
          return _appSyllabusCache;
        }
      } catch (err) {
        if (_appSyllabusCache) return _appSyllabusCache;
      }
    }
    if (_appSyllabusCache) return _appSyllabusCache;
    try {
      const res = await fetch('/syllabus-app-data.json');
      if (!res.ok) throw new Error('Failed to load syllabus-app-data.json');
      _appSyllabusCache = await res.json();
      return _appSyllabusCache;
    } catch (err) {
      console.error('Error loading app syllabus data:', err);
      return { semesters: [], electives: [], clusters: [] };
    }
  }

  function normalizeLookupText(val) {
    return String(val || '')
      .toLowerCase()
      .replace(/,/g, ', ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function getAllAppCourses(appData) {
    if (!appData) return [];
    const core = (appData.semesters || [])
      .flatMap(s => (s.courses || []).map(c => ({
        ...c,
        semesterRoman: s.semesterRoman || c.semester,
        year: c.year || s.year
      })))
      .filter(c => !c.isElectiveSlot);
    const electives = (appData.electives || []).map(c => ({
      ...c,
      isElective: true
    }));
    return [...core, ...electives];
  }

  function isGenericCourseCode(code) {
    const c = String(code || '').trim().toLowerCase();
    return !c || c === 'ele' || c === 'ele-i' || c === 'ele-ii' || c === 'course' || c === 'custom';
  }

  function findAppCourse(appData, queryOrCourse) {
    if (!appData || !queryOrCourse) return null;
    const all = getAllAppCourses(appData);
    if (!all.length) return null;

    const rawCode = typeof queryOrCourse === 'object' ? (queryOrCourse.code || '') : '';
    const rawTitle = typeof queryOrCourse === 'object' ? (queryOrCourse.title || '') : String(queryOrCourse);
    const rawOriginalTitle = typeof queryOrCourse === 'object' ? (queryOrCourse.originalTitle || '') : '';

    const normCode = normalizeLookupText(rawCode);
    const titleCandidates = [rawTitle, rawOriginalTitle]
      .map(normalizeLookupText)
      .filter(Boolean);

    // 1. Exact normalized title match (disambiguates electives sharing code "ELE")
    for (const qTitle of titleCandidates) {
      const exactTitle = all.find(c => {
        const cTitle = normalizeLookupText(c.title);
        const cCombo = normalizeLookupText(`${c.code}-${c.title}`);
        const cSpaceCombo = normalizeLookupText(`${c.code} ${c.title}`);
        return cTitle === qTitle || cCombo === qTitle || cSpaceCombo === qTitle;
      });
      if (exactTitle) return exactTitle;
    }

    // 2. Exact non-generic course code match (handles teacher-renamed subjects)
    if (!isGenericCourseCode(normCode)) {
      const byCode = all.find(c => normalizeLookupText(c.code) === normCode);
      if (byCode) return byCode;
    }

    // 3. String query as exact code (when passed a bare code string)
    if (typeof queryOrCourse === 'string' && !isGenericCourseCode(normalizeLookupText(queryOrCourse))) {
      const qNorm = normalizeLookupText(queryOrCourse);
      const byCodeStr = all.find(c => normalizeLookupText(c.code) === qNorm);
      if (byCodeStr) return byCodeStr;
    }

    // 4. Partial normalized title match (avoid generic query strings)
    for (const qTitle of titleCandidates) {
      if (qTitle.length < 3) continue;
      const partial = all.find(c => {
        const cTitle = normalizeLookupText(c.title);
        const cCode = normalizeLookupText(c.code);
        return cTitle.includes(qTitle) || qTitle.includes(cTitle) || (!isGenericCourseCode(cCode) && cCode === qTitle);
      });
      if (partial) return partial;
    }

    return null;
  }

  function getCourseUnitsPreferApp(appData, course) {
    if (!course) return [];
    const appCourse = findAppCourse(appData, course);
    if (appCourse && Array.isArray(appCourse.units) && appCourse.units.length > 0) {
      return appCourse.units.map(u => ({
        num: String(u.unitNumber),
        unitNumber: Number(u.unitNumber),
        title: u.title,
        hrs: u.hours || '',
        topics: Array.isArray(u.topics) ? u.topics : [],
        displayName: `Unit ${u.unitNumber}: ${u.title}${u.hours ? ` (${u.hours})` : ''}`,
        fromAppSyllabus: true
      }));
    }
    return course.contents ? parseCourseUnits(course.contents) : [];
  }

  function parseCourseUnits(rawContents) {
    if (!rawContents) return [];
    const lines = rawContents.split('\n');
    const units = [];
    let currentUnit = null;

    for (let line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;

      // Stop if bibliography / textbooks header reached
      if (/^(?:Text\s*books?|Reference\s*books?|References?|Suggested\s*Readings?|Recommended\s*Books?):/i.test(trimmed)) {
        break;
      }

      // Unit match regex like "1. Introduction  5 hrs" or "Unit 1: Introduction" or "Chapter 1: ..."
      const unitMatch = trimmed.match(/^(?:Unit\s*|Chapter\s*)?(\d+)[\.\:]\s+([A-Za-z].*?)(?:\s+[\(\[]?(\d+\s*hrs?|\d+\s*hours?)[\)\]]?)?$/i);
      const isSubtopic = /^\d+\.\d+/.test(trimmed);

      if (unitMatch && !isSubtopic) {
        if (currentUnit) units.push(currentUnit);
        currentUnit = {
          num: unitMatch[1],
          title: unitMatch[2].replace(/\s+\d+\s*(?:hrs?|hours?)$/i, '').replace(/[\(\[\)\]]/g, '').trim(),
          hrs: unitMatch[3] || '',
          topics: []
        };
      } else if (currentUnit) {
        currentUnit.topics.push(trimmed);
      } else {
        if (!currentUnit) {
          currentUnit = { num: '1', title: 'Curriculum Contents', hrs: '', topics: [trimmed] };
        }
      }
    }
    if (currentUnit) units.push(currentUnit);

    return units.map(u => ({
      ...u,
      displayName: `Unit ${u.num}: ${u.title}${u.hrs ? ` (${u.hrs})` : ''}`
    }));
  }

  function getFormattedSemesters(data) {
    if (!data || !data.semesters) return [];
    const list = [];

    data.semesters.forEach(s => {
      const isPlus2 = String(s.semester || s.semesterRoman || '').trim() === '+2';
      list.push({
        id: isPlus2 ? 'Sem_Plus2' : `Sem_${s.semester}`.replace(/\s+/g, '_'),
        rawSemester: s.semester || s.semesterRoman,
        year: s.year,
        semester: s.semester || s.semesterRoman,
        title: isPlus2 ? `${s.year || 'Class 12 (+2)'}` : `${s.year} &middot; Semester ${s.semester}`,
        shortName: isPlus2 ? '+2' : `Semester ${s.semester}`,
        displayPill: isPlus2 ? '+2' : `Sem ${s.semester}`,
        fullLabel: isPlus2 ? '+2 Science (Class 12)' : `${s.year} — Semester ${s.semester}`,
        courses: s.courses || []
      });
    });

    if (data.electives && data.electives.length > 0) {
      list.push({
        id: 'Electives',
        rawSemester: 'Electives',
        year: 'Electives',
        semester: 'Electives',
        title: 'Electives & Specializations',
        shortName: 'Electives',
        displayPill: 'Electives',
        fullLabel: 'Electives (Specialization Tracks)',
        courses: data.electives
      });
    }

    return list;
  }

  function findCourse(data, courseTitleOrCode) {
    if (!data) return null;
    const query = String(courseTitleOrCode).toLowerCase().trim().replace(/_/g, ' ');
    
    // Check in semesters
    for (const sem of (data.semesters || [])) {
      for (const c of (sem.courses || [])) {
        const cTitle = c.title.toLowerCase().trim();
        const cCode = c.code ? c.code.toLowerCase().trim() : '';
        const cCombo = `${cCode} ${cTitle}`.trim();
        const cSlug = `${cCode}-${cTitle}`.toLowerCase().replace(/[^a-z0-9]+/g, '-');
        const qSlug = query.replace(/[^a-z0-9]+/g, '-');

        if (cTitle === query || cCode === query || cCombo === query || cSlug === qSlug || cTitle.includes(query)) {
          return { ...c, semester: `Semester ${sem.semester}`, rawSemester: sem.semester, year: sem.year };
        }
      }
    }
    // Check in electives
    for (const c of (data.electives || [])) {
      const cTitle = c.title.toLowerCase().trim();
      const cCode = c.code ? c.code.toLowerCase().trim() : '';
      if (cTitle === query || cCode === query || cTitle.includes(query)) {
        return { ...c, semester: 'Electives', rawSemester: 'Electives', year: 'Electives' };
      }
    }
    return null;
  }

  function getAllCourses(data) {
    if (!data) return [];
    const courses = [];
    (data.semesters || []).forEach(s => {
      const semKey = s.semester || s.semesterRoman || 'I';
      const isPlus2 = String(semKey).trim() === '+2';
      (s.courses || []).forEach(c => {
        courses.push({
          ...c,
          year: s.year,
          semester: isPlus2 ? '+2 Science' : `Semester ${semKey}`,
          rawSemester: semKey,
          semId: isPlus2 ? 'Sem_Plus2' : `Sem_${semKey}`
        });
      });
    });
    (data.electives || []).forEach(c => {
      courses.push({
        ...c,
        year: 'Electives',
        semester: 'Electives',
        rawSemester: 'Electives',
        semId: 'Electives'
      });
    });
    return courses;
  }

  function normalizeSemester(val) {
    if (!val) return 'I';
    const str = String(val).trim().toUpperCase();
    if (str === '+2' || str === 'PLUS2' || str.includes('+2') || str === 'CLASS 12' || str === 'CLASS12') return '+2';
    if (str === 'ELECTIVES' || str.includes('ELECTIVE')) return 'Electives';
    if (str === 'GENERAL' || str.includes('GENERAL')) return 'General';
    
    if (str === 'VIII' || str.includes('VIII') || str === '8' || str.includes(' 8') || str.endsWith('_8') || str.endsWith('-8')) return 'VIII';
    if (str === 'VII' || str.includes('VII') || str === '7' || str.includes(' 7') || str.endsWith('_7') || str.endsWith('-7')) return 'VII';
    if (str === 'VI' || str.includes('VI') || str === '6' || str.includes(' 6') || str.endsWith('_6') || str.endsWith('-6')) return 'VI';
    if (str === 'IV' || str.includes('IV') || str === '4' || str.includes(' 4') || str.endsWith('_4') || str.endsWith('-4')) return 'IV';
    if (str === 'V' || str.includes('V') || str === '5' || str.includes(' 5') || str.endsWith('_5') || str.endsWith('-5')) return 'V';
    if (str === 'III' || str.includes('III') || str === '3' || str.includes(' 3') || str.endsWith('_3') || str.endsWith('-3')) return 'III';
    if (str === 'II' || str.includes('II') || str === '2' || str.includes(' 2') || str.endsWith('_2') || str.endsWith('-2')) return 'II';
    if (str === 'I' || str.includes('I') || str === '1' || str.includes(' 1') || str.endsWith('_1') || str.endsWith('-1')) return 'I';
    
    return val;
  }

  window.SyllabusHelper = {
    loadSyllabusData,
    loadAppSyllabusData,
    loadPlus2SyllabusData,
    parseCourseUnits,
    getFormattedSemesters,
    findCourse,
    findAppCourse,
    getAllCourses,
    getAllAppCourses,
    getCourseUnitsPreferApp,
    normalizeSemester
  };
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = window.SyllabusHelper;
  }
})(typeof window !== 'undefined' ? window : globalThis);
