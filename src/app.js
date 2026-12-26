// SEC2021 · My Work — student page. Everything happens in this browser:
// the code + ID unlock one encrypted bundle; nothing is sent anywhere.
import {
  ITERATIONS, TEACHER_TOKEN_LEN, normalizeId, normalizeToken, fromHex,
  deriveMaster, locatorOf, decryptBundle, unpackPayload,
} from './crypto.js?v=4';
import { createViewer } from './viewer.js?v=4';
import { t, getLang, applyLang } from './i18n.js?v=4';

const IDLE_MS = 15 * 60 * 1000;
const THEME_KEY = 'sec2021_portal_theme';
const KIND_ORDER = ['quiz', 'midterm', 'assignment', 'project', 'practical', 'lab', 'final', 'activity'];

const $ = (id) => document.getElementById(id);
const views = { login: $('loginView'), teacher: $('teacherView'), home: $('homeView'), item: $('itemView') };
const viewer = createViewer({ pageOf: (i, n) => t('pageOf', i, n), scannedOf: (i, n) => t('scannedOf', i, n) });
let current = { view: 'login', id: null };
let session = null;   // the open student page: { data, blobs, urls: Map }
let teacher = null;   // teacher sign-in only: { data, open: Map(student id -> session) }
let idleTimer = null;

// ---------- small DOM helper (text only — never innerHTML with data) ----------
function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) if (c != null && c !== false) el.append(c.nodeType ? c : String(c));
  return el;
}
const svg = (d, cls = 'chev') => {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('class', cls); s.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path'); p.setAttribute('d', d); s.append(p);
  return s;
};
const fmt = (n) => (Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/0$/, ''));
const fmtDate = (iso) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso ?? '');
  return m ? `${Number(m[3])} ${t('months')[Number(m[2]) - 1]} ${m[1]}` : null;
};
// English course content inside an Arabic page keeps its own direction.
const en = (tag, attrs, ...kids) => h(tag, { ...attrs, dir: 'ltr', lang: 'en' }, ...kids);
// Arabic text that quotes English: isolate each Latin run so the word order stays right.
function mixed(text) {
  return String(text).split(/("[^"\u0600-\u06FF]*"|“[^”\u0600-\u06FF]*”|'[A-Za-z][^'\u0600-\u06FF]*'|[A-Za-z][^\u0600-\u06FF"“”«»،؛]*[A-Za-z0-9)'’]|\d+(?:[-–/]\d+)+|\d+(?:\.\d+)?%)/)
    .map((part, i) => (i % 2 ? h('bdi', { dir: 'ltr', lang: 'en' }, part) : part));
}
const arText = (text) => text && h('span', { class: 'pt-ar', dir: 'rtl', lang: 'ar' }, mixed(text));
const enText = (text) => text && en('span', { class: 'pt-en' }, text);
// Item titles exist in both languages; show the one that matches the page.
const titleOf = (it, tag, attrs = {}) => (getLang() === 'ar' && it.titleAr
  ? h(tag, { ...attrs, dir: 'rtl', lang: 'ar' }, mixed(it.titleAr))
  : en(tag, attrs, it.title));

// ---------- language ----------
applyLang();
$('langBtn').addEventListener('click', () => {
  applyLang(getLang() === 'ar' ? 'en' : 'ar');
  if (teacher) renderTeacher();
  if (session && current.view === 'home') renderHome();
  if (session && current.view === 'item') renderItem(current.id);
  renderTeacherBar(current.view);
});

// ---------- theme ----------
function storedTheme() { try { return localStorage.getItem(THEME_KEY); } catch { return null; } }
function applyTheme(t) { if (t) document.documentElement.dataset.theme = t; else delete document.documentElement.dataset.theme; }
applyTheme(storedTheme());
$('themeBtn').addEventListener('click', () => {
  const dark = document.documentElement.dataset.theme
    ? document.documentElement.dataset.theme === 'dark'
    : matchMedia('(prefers-color-scheme: dark)').matches;
  const next = dark ? 'light' : 'dark';
  applyTheme(next);
  try { localStorage.setItem(THEME_KEY, next); } catch { /* private mode */ }
});

// ---------- views ----------
function show(name) {
  current.view = name;
  for (const [k, el] of Object.entries(views)) el.hidden = k !== name;
  $('signOutBtn').hidden = name === 'login';
  renderTeacherBar(name);
  document.body.classList.toggle('signed-in', name !== 'login');
  window.scrollTo(0, 0);
  $('main').focus({ preventScroll: true });
}

// ---------- sign in ----------
const form = $('loginForm'), btn = $('loginBtn'), err = $('loginError'), notice = $('loginNotice');

$('code').addEventListener('input', (e) => {
  // friendly grouping: XXXX-XXXX-XXXX while typing (the teacher code is longer)
  const raw = e.target.value.toUpperCase().replace(/[^0-9A-Z]/g, '').slice(0, TEACHER_TOKEN_LEN);
  const grouped = raw.match(/.{1,4}/g)?.join('-') ?? '';
  if (grouped !== e.target.value) e.target.value = grouped;
});

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  err.hidden = true; notice.hidden = true;
  btn.disabled = true;
  btn.querySelector('.btn-label').textContent = t('opening');
  try {
    const opened = await unlock($('sid').value, $('code').value);
    form.reset();
    if (opened.data.role === 'teacher') {
      teacher = { data: opened.data, open: new Map() };
      renderTeacher();
      history.replaceState({ view: 'teacher' }, '');
      show('teacher');
    } else {
      session = opened;
      renderHome();
      history.replaceState({ view: 'home' }, '');
      show('home');
    }
    armIdle();
  } catch (ex) {
    if (ex && ex.message === 'offline') {
      notice.textContent = t('offline');
      notice.hidden = false;
    } else {
      err.hidden = false;
    }
    $('code').select();
  } finally {
    btn.disabled = false;
    btn.querySelector('.btn-label').textContent = t('openBtn');
  }
});

async function unlock(rawId, rawCode) {
  let meta;
  try {
    const r = await fetch('meta.json', { cache: 'no-store' });
    if (!r.ok) throw new Error();
    meta = await r.json();
  } catch { throw new Error('offline'); }
  if (!(meta.iterations >= ITERATIONS)) throw new Error('weak build');

  const id = normalizeId(rawId), code = normalizeToken(rawCode);
  // Same work whether or not the input is well-formed, so timing reveals nothing.
  const master = await deriveMaster(id ?? '0', code ?? 'INVALIDINPUT', fromHex(meta.deploySalt), meta.iterations);
  if (!id || !code) throw new Error('denied');
  const loc = await locatorOf(master);
  let res;
  try { res = await fetch(`bundles/${loc}.bin`, { cache: 'no-store' }); } catch { throw new Error('offline'); }
  if (!res.ok) throw new Error('denied');
  let plain;
  try { plain = await decryptBundle(master, loc, new Uint8Array(await res.arrayBuffer())); } catch { throw new Error('denied'); }
  master.fill(0);
  const { data, blobs } = unpackPayload(plain);
  if ((data.role === 'teacher' ? data.teacher?.id : data.student?.id) !== id) throw new Error('denied');
  return { data, blobs, urls: new Map() };
}

function blobUrl(i) {
  if (!session.urls.has(i)) {
    const b = session.blobs[i];
    session.urls.set(i, URL.createObjectURL(new Blob([b.bytes], { type: b.type })));
  }
  return session.urls.get(i);
}

function signOut(reason) {
  if (viewer.isOpen()) viewer.hide();
  for (const s of new Set([session, ...(teacher?.open.values() ?? [])])) if (s) for (const u of s.urls.values()) URL.revokeObjectURL(u);
  session = null; teacher = null;
  clearTimeout(idleTimer);
  views.teacher.replaceChildren(); views.home.replaceChildren(); views.item.replaceChildren();
  form.reset(); err.hidden = true;
  notice.hidden = !reason; notice.textContent = reason ?? '';
  history.replaceState(null, '');
  show('login');
}
$('signOutBtn').addEventListener('click', () => signOut());

function armIdle() {
  clearTimeout(idleTimer);
  if (session || teacher) idleTimer = setTimeout(() => signOut(t('idle')), IDLE_MS);
}
for (const ev of ['pointerdown', 'keydown', 'scroll', 'touchstart']) addEventListener(ev, armIdle, { passive: true });

addEventListener('popstate', async (e) => {
  if (!session && !teacher) return;
  if (viewer.isOpen()) viewer.hide();
  if (teacher) {
    if (!e.state?.sid) { session = null; show('teacher'); return; }
    if (!(await selectStudent(e.state.sid))) return;
  }
  if (e.state?.view === 'item') renderItem(e.state.id, false);
  else { show('home'); }
});

// ---------- teacher sign-in: all students, and each student's own page ----------
// Opens the student's own bundle with the key material in the teacher bundle.
async function selectStudent(id) {
  const s = teacher?.data.students.find((x) => x.id === id);
  if (!s) return false;
  const holder = teacher;
  if (!holder.open.has(id)) {
    try {
      const res = await fetch(`bundles/${s.loc}.bin`, { cache: 'no-store' });
      if (!res.ok) throw new Error('missing');
      const { data, blobs } = unpackPayload(await decryptBundle(fromHex(s.key), s.loc, await res.arrayBuffer()));
      if (data.student?.id !== id) throw new Error('mismatch');
      holder.open.set(id, { data, blobs, urls: new Map() });
    } catch {
      if (teacher !== holder) return false;
      session = null; renderTeacher(t('teacherOpenError')); show('teacher');
      return false;
    }
  }
  if (teacher !== holder) return false;   // signed out while loading
  session = holder.open.get(id);
  renderHome();
  return true;
}
let selecting = false;
async function openStudent(id, replace = false) {
  if (selecting) return;
  selecting = true;
  try {
    if (!(await selectStudent(id))) return;
    history[replace ? 'replaceState' : 'pushState']({ view: 'home', sid: id }, '');
    show('home');
  } finally { selecting = false; }
}

function renderTeacher(error) {
  const { students, course } = teacher.data;
  const columns = students[0]?.items ?? [];
  const frac = (a, b) => h('bdi', { dir: 'ltr' }, `${fmt(a)} / ${fmt(b)}`);
  const cell = (label, value) => h('span', { class: 'st-cell' }, h('span', { class: 'st-label' }, label), h('span', { class: 'st-val' }, value));
  const mean = (list) => (list.length ? Math.round(list.reduce((a, b) => a + b, 0) / list.length * 100) / 100 : null);
  const cells = (scores, total) => h('span', { class: 'st-marks' }, scores, h('span', { class: 'st-total' }, total));

  const rows = students.map((s) => h('li', {}, h('button', { type: 'button', class: 'st-row', onclick: () => openStudent(s.id) },
    h('span', { class: 'st-who' }, h('bdi', { class: 'st-name', dir: 'rtl', lang: 'ar' }, s.name), h('bdi', { class: 'mono st-id', dir: 'ltr' }, s.id)),
    cells(s.items.map((i) => cell(titleOf(i, 'span'), i.status === 'graded' ? frac(i.score, i.max) : t('status')[i.status])),
      cell(t('teacherTotal'), frac(s.earned, s.outOf))))));

  const avg = h('div', { class: 'st-row st-avg' }, h('span', { class: 'st-who' }, h('span', { class: 'st-name' }, t('teacherAverage'))),
    cells(columns.map((c) => {
      const m = mean(students.map((s) => s.items.find((i) => i.id === c.id)).filter((i) => i?.status === 'graded').map((i) => i.score));
      return cell(titleOf(c, 'span'), m == null ? '—' : frac(m, c.max));
    }), cell(t('teacherTotal'), h('bdi', { dir: 'ltr' }, fmt(mean(students.map((s) => s.earned)) ?? 0)))));

  views.teacher.replaceChildren(
    h('div', { class: 'hello' },
      h('p', { class: 'eyebrow' }, h('bdi', { dir: 'ltr' }, course?.code ?? 'SEC2021'), ' · ', t('teacherEyebrow')),
      h('h1', { id: 'teacherTitle' }, t('teacherTitle')),
      h('p', { class: 'hello-meta' }, h('span', {}, t('teacherCount', students.length)), h('span', {}, t('teacherHint')))),
    ...(error ? [h('div', { class: 'alert st-error', role: 'alert' }, error)] : []),
    h('ul', { class: 'st-list' }, rows), avg);
}

function renderTeacherBar(name) {
  const bar = $('teacherBar');
  const on = !!teacher && !!session && (name === 'home' || name === 'item');
  bar.hidden = !on;
  if (!on) { bar.replaceChildren(); return; }
  const list = teacher.data.students, i = list.findIndex((s) => s.id === session.data.student.id);
  const step = (j, label, d) => h('button', { type: 'button', class: 'st-step', disabled: !list[j], 'aria-label': label, title: label,
    onclick: () => openStudent(list[j].id, true) }, svg(d));
  bar.setAttribute('aria-label', t('teacherEyebrow'));
  bar.replaceChildren(
    h('button', { type: 'button', class: 'st-all', onclick: () => { session = null; history.pushState({ view: 'teacher' }, ''); show('teacher'); } }, t('teacherBack')),
    h('span', { class: 'st-now' }, h('span', { class: 'st-label' }, t('teacherViewing')), h('bdi', { dir: 'rtl', lang: 'ar' }, list[i].name)),
    h('span', { class: 'st-steps' }, step(i - 1, t('teacherPrev'), 'M15 5l-7 7 7 7'), h('bdi', { dir: 'ltr' }, `${i + 1} / ${list.length}`), step(i + 1, t('teacherNext'), 'M9 5l7 7-7 7')));
}

// ---------- home ----------
function chip(status) { return h('span', { class: `chip ${status}` }, t('status')[status] ?? status); }

function renderHome() {
  const { student, categories, items, course } = session.data;
  const section = student.section ? t('section', student.section) : null;

  const hello = h('div', { class: 'hello' },
    h('p', { class: 'eyebrow' }, h('bdi', { dir: 'ltr' }, course?.code ?? 'SEC2021'), ' · ', t('term')),
    h('h1', { id: 'homeTitle' }, h('bdi', { class: 'name', dir: 'rtl', lang: 'ar' }, student.name)),
    h('p', { class: 'hello-meta' },
      h('span', {}, t('id'), ' ', h('bdi', { class: 'mono', dir: 'ltr' }, student.id)),
      section && h('span', {}, section)));

  const rows = categories.map((c) => h('li', { class: 'marks-row' },
    h('span', { class: 'cat' }, t('categories')[c.key] ?? c.label, h('span', { class: 'weight' }, mixed(t('ofCourse', c.weight)))),
    c.recorded
      ? h('span', { class: 'val' }, h('bdi', { dir: 'ltr' }, `${fmt(c.earned)} / ${fmt(c.outOf)}`))
      : h('span', { class: 'val none' }, t('notMarked'))));
  const marks = h('section', { class: 'card marks', 'aria-labelledby': 'marksTitle' },
    h('h2', { id: 'marksTitle' }, t('marksTitle')),
    h('p', { class: 'marks-sub' }, t('marksSub')),
    h('ul', { class: 'marks-grid' }, rows),
    h('p', { class: 'marks-note' }, t('marksNote')));

  const groups = KIND_ORDER.map((kind) => {
    const label = t('kinds')[kind][0];
    const list = items.filter((i) => i.kind === kind);
    if (!list.length) return null;
    return h('section', { class: 'group' },
      h('h2', {}, label, h('span', { class: 'count' }, String(list.length))),
      h('ul', { class: 'items' }, list.map(itemCard)));
  });

  views.home.replaceChildren(hello, marks, ...groups.filter(Boolean));
}

function itemCard(it) {
  const open = it.state === 'published';
  const sub = [it.module ? t('module', it.module) : null, fmtDate(it.date)].filter(Boolean).join(' · ');
  const side = h('span', { class: 'item-side' },
    chip(it.status),
    it.status === 'graded' && h('span', { class: 'item-score' }, h('bdi', { dir: 'ltr' }, `${fmt(it.score)} / ${fmt(it.max)}`)));
  return h('li', {}, h('button', {
    type: 'button', class: 'item-btn', disabled: !open,
    onclick: () => { history.pushState({ view: 'item', id: it.id, sid: teacher ? session.data.student.id : undefined }, ''); renderItem(it.id); },
  },
  titleOf(it, 'span', { class: 'item-title' }),
  sub && h('span', { class: 'item-sub' }, sub),
  side));
}

// ---------- feedback: one card per part of the sheet ----------
// The summary becomes the first card (its title comes from summaryRef, or from a
// leading "Part A:" in the text). Points whose title starts with "Item" are the
// details of that first part, so they are shown inside its card.
function feedbackList(fb) {
  if (fb.lang === 'ar') return feedbackListAr(fb);
  const points = fb.points ?? [];
  const isDetail = (p) => /^Item\b/.test(p.ref ?? '');
  const cards = [];
  if (fb.summary) {
    let ref = fb.summaryRef ?? null, text = fb.summary;
    const m = !ref && /^(Part [A-Z])\s*:\s*([\s\S]*)$/.exec(text);
    if (m) { ref = m[1]; text = m[2].charAt(0).toUpperCase() + m[2].slice(1); }
    const details = points.filter(isDetail);
    cards.push(h('li', {},
      ref && h('span', { class: 'ref' }, ref),
      h('span', { class: 'pt-text' }, text),
      arText(fb.summaryAr),
      details.length > 0 && h('ul', { class: 'subpoints' }, details.map((p) =>
        h('li', {}, h('span', { class: 'subref' }, p.ref), h('span', {}, p.text), arText(p.textAr))))));
  }
  for (const p of points) {
    if (fb.summary && isDetail(p)) continue;
    cards.push(h('li', {}, p.ref && h('span', { class: 'ref' }, p.ref), h('span', { class: 'pt-text' }, p.text), arText(p.textAr)));
  }
  return en('ul', { class: 'points' }, cards);
}

// SEC2021: the feedback is Arabic. Each point may carry the same point in
// English (textEn) under it. Points whose title starts with «الفقرة» or "Item"
// are details of the first card (for example the questions a student missed).
function feedbackListAr(fb) {
  const points = fb.points ?? [];
  const isDetail = (p) => /^(الفقرة\s|Item\b)/.test(p.ref ?? '');
  const ar = (tag, attrs, text) => h(tag, { ...attrs, dir: 'rtl', lang: 'ar' }, mixed(text));
  const cards = [];
  if (fb.summary) {
    const details = points.filter(isDetail);
    cards.push(h('li', {},
      fb.summaryRef && ar('span', { class: 'ref' }, fb.summaryRef),
      ar('span', { class: 'pt-text' }, fb.summary),
      enText(fb.summaryEn),
      details.length > 0 && h('ul', { class: 'subpoints' }, details.map((p) =>
        h('li', {}, ar('span', { class: 'subref' }, p.ref), ar('span', {}, p.text), enText(p.textEn))))));
  }
  for (const p of points) {
    if (fb.summary && isDetail(p)) continue;
    cards.push(h('li', {}, p.ref && ar('span', { class: 'ref' }, p.ref), ar('span', { class: 'pt-text' }, p.text), enText(p.textEn)));
  }
  return h('ul', { class: 'points', dir: 'rtl', lang: 'ar' }, cards);
}

// ---------- one item ----------
function renderItem(id) {
  const it = session.data.items.find((x) => x.id === id);
  if (!it) return;
  current.id = id;
  const kindLabel = t('kinds')[it.kind]?.[1] ?? '';
  const meta = [kindLabel, it.module ? t('module', it.module) : null, fmtDate(it.date)].filter(Boolean).join(' · ');

  const parts = [
    h('button', { type: 'button', class: 'back', onclick: () => history.back() },
      svg('M15 5l-7 7 7 7'), t('back')),
    h('div', { class: 'item-head' },
      titleOf(it, 'h1'),
      h('div', { class: 'row' }, chip(it.status), h('span', {}, meta))),
  ];

  if (it.status === 'graded') {
    parts.push(h('div', { class: 'score-box' },
      h('bdi', { class: 'big', dir: 'ltr' }, `${fmt(it.score)} / ${fmt(it.max)}`),
      it.scaled != null && h('span', {}, mixed(t('scaled', fmt(it.scaled), fmt(it.weight))))));
  }

  // Marks given in full to everyone (e.g. the Office items): before and after, per question and in total.
  for (const g of it.status === 'graded' ? it.feedback?.adjustments ?? [] : []) {
    const num = (n) => h('bdi', { dir: 'ltr' }, fmt(n));
    parts.push(h('section', { class: 'card panel adj', 'aria-label': g.titleAr },
      h('h2', { dir: 'rtl', lang: 'ar' }, mixed(g.titleAr)),
      g.noteAr && h('p', { dir: 'rtl', lang: 'ar' }, mixed(g.noteAr)),
      h('div', { class: 'adj-wrap' }, h('table', { class: 'adj-table' },
        h('thead', {}, h('tr', {}, h('th', { scope: 'col' }, t('adjQuestion')), h('th', { scope: 'col' }, t('adjBefore')),
          h('th', { scope: 'col' }, t('adjAfter')), h('th', { scope: 'col' }, t('adjOf')))),
        h('tbody', {}, ...g.rows.map((x) => h('tr', { class: x.before < x.after ? 'up' : null },
          h('th', { scope: 'row' }, h('bdi', { dir: 'rtl', lang: 'ar' }, mixed(x.labelAr))), h('td', {}, num(x.before)), h('td', {}, num(x.after)), h('td', {}, num(x.max))))),
        h('tfoot', {}, h('tr', {}, h('th', { scope: 'row' }, t('adjTotal')), h('td', {}, num(g.before)), h('td', {}, num(g.after)), h('td', {}, num(g.max)))))),
      g.weight != null && h('p', { class: 'muted' }, mixed(t('adjScaled', fmt(g.scaledBefore), fmt(g.scaledAfter), fmt(g.weight))))));
  }

  const intro = {
    completed: it.graded ? null : t('introCompleted'),
    graded: it.graded ? null : t('introPractice'),
    not_submitted: t('introMissing'),
    excused: t('introExcused'),
  }[it.status];

  const fb = it.feedback;
  if (intro || fb) {
    const panel = h('section', { class: 'card panel', 'aria-labelledby': 'fbTitle' }, h('h2', { id: 'fbTitle' }, fb ? t('feedback') : t('statusTitle')));
    if (intro) panel.append(h('p', { class: 'muted' }, intro));
    const second = fb && (fb.lang === 'ar'
      ? [fb.summaryEn, ...(fb.points ?? []).map((p) => p.textEn)]
      : [fb.summaryAr, ...(fb.points ?? []).map((p) => p.textAr)]).some(Boolean);
    const langNote = second ? t('feedbackLangBoth') : t('feedbackLang');
    if (fb && langNote) panel.append(h('p', { class: 'fb-lang' }, langNote));
    if (fb) panel.append(feedbackList(fb));
    if (fb) panel.append(h('p', { class: 'review-note' }, t('reviewed')));
    parts.push(panel);
  }

  if (it.pages?.length) {
    const urls = it.pages.map(blobUrl);
    parts.push(h('section', { class: 'card panel', 'aria-labelledby': 'pgTitle' },
      h('h2', { id: 'pgTitle' }, t('sheet')),
      h('p', { class: 'muted' }, t('sheetHint')),
      h('div', { class: 'pages' }, urls.map((u, i) =>
        h('button', { type: 'button', class: 'page-thumb', onclick: () => viewer.show(urls, i), 'aria-label': t('openPage', i + 1) },
          h('img', { src: u, alt: '', loading: 'lazy' }), h('span', {}, t('page', i + 1)))))));
  }

  views.item.replaceChildren(...parts);
  show('item');
}
