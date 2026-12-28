import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { ROOT, readJson, updateJson, writeJson } from './lib/store.js';
import { findCourses, loadCourse, saveRole } from './lib/materials.js';
import { checkQuestion, coursePapers, makeDrill, makeMock, makeRecipe, markPaper, weakTopics } from './lib/pipeline.js';
import { topicStates } from './lib/checks.js';
import { crossOff, readNotes } from './lib/notes.js';
import * as moodle from './lib/moodle.js';

const PORT = Number(process.env.PORT || 4317);
const PUBLIC = path.join(ROOT, 'public');
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.woff2': 'font/woff2', '.svg': 'image/svg+xml' };
const HOSTS = new Set([`localhost:${PORT}`, `127.0.0.1:${PORT}`]);
const ORIGINS = new Set([...HOSTS].map((host) => `http://${host}`));
const ID = /^[a-z0-9]{1,200}$/;
const SAFE_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Cross-Origin-Opener-Policy': 'same-origin',
};
const UUID = /^[0-9a-f-]{36}$/;

const jobs = new Map();
const running = new Map();

function startJob(key, work) {
  const current = jobs.get(running.get(key));
  if (current?.state === 'running') return current;
  const job = { id: randomUUID(), state: 'running', step: 'Starting', steps: [], startedAt: Date.now() };
  jobs.set(job.id, job);
  running.set(key, job.id);
  const report = (step) => {
    job.step = step;
    if (!step.startsWith('Downloading')) job.steps.push({ step, at: Date.now() - job.startedAt });
  };
  work(report).then(
    (result) => Object.assign(job, { state: 'done', result }),
    (error) => {
      console.error(error);
      Object.assign(job, { state: 'failed', error: error.message });
    },
  );
  return job;
}

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

async function readBody(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 2 * 1024 * 1024) throw new HttpError(413, 'That is too much text.');
    chunks.push(chunk);
  }
  if (!size) return {};
  let body;
  try {
    body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    body = null;
  }
  if (!body || typeof body !== 'object') throw new HttpError(400, 'The request was not valid.');
  return body;
}

const summary = (paper) => ({
  id: paper.id, kind: paper.kind, size: paper.size, title: paper.title, createdAt: paper.createdAt,
  status: paper.status, points: paper.points, score: paper.score, count: paper.questions.length,
  answered: Object.values(paper.answers).filter((answer) => String(answer ?? '').trim() !== '').length,
});

function forStudent(paper) {
  if (paper.status === 'marked') return paper;
  return {
    ...paper,
    questions: paper.questions.map((question) => (paper.checked?.[question.id] ? question : hideAnswer(question))),
  };
}

const hideAnswer = ({ id, section, type, topic, passage_id, prompt, options, points }) => ({ id, section, type, topic, passage_id, prompt, options, points });

function cleanRecipe(input) {
  const lines = (value) => (Array.isArray(value) ? value : []).map((item) => String(item).trim()).filter(Boolean);
  const sections = (Array.isArray(input.sections) ? input.sections : []).map((section) => ({
    name: String(section.name || 'Questions'),
    type: ['mcq', 'fill', 'open'].includes(section.type) ? section.type : 'open',
    count: Math.min(60, Math.max(1, Math.round(Number(section.count)) || 1)),
    points_each: Math.max(0.1, Number(section.points_each) || 1),
    instructions: String(section.instructions || ''),
  }));
  const topics = [...new Set(lines(input.topics))];
  if (!sections.length || !topics.length) throw new HttpError(400, 'A recipe needs at least one section and one topic.');
  return {
    exam_title: String(input.exam_title || 'Mock exam'),
    language: String(input.language || 'English'),
    duration_minutes: Math.min(600, Math.max(5, Math.round(Number(input.duration_minutes)) || 60)),
    evidence: ['past_exam', 'syllabus_only', 'none'].includes(input.evidence) ? input.evidence : 'none',
    evidence_note: String(input.evidence_note || ''),
    sections, topics, style: lines(input.style), marking: lines(input.marking),
  };
}

async function courseView(id) {
  const course = await loadCourse(id);
  if (!course) throw new HttpError(404, 'That course was not found.');
  const papers = await coursePapers(id);
  const recipe = await readJson(`courses/${id}/recipe.json`);
  const notes = await readNotes(id);
  return {
    id, name: course.name,
    files: course.files.map(({ pages, ...file }) => ({ ...file, pages: pages.length })),
    recipe,
    notes,
    canDrill: Boolean(recipe) && weakTopics(recipe, papers, notes.filter((note) => note.state !== 'fixed')).length > 0,
    papers: papers.map(summary),
    topics: topicStates(papers),
  };
}

async function api(method, parts, request) {
  const [area, id, action] = parts;
  const route = `${method} ${area}${id ? '/:id' : ''}${action ? `/${action}` : ''}`;
  if (area === 'courses' && id && !ID.test(id)) throw new HttpError(404, 'Not found.');
  if (area === 'papers' && !UUID.test(id || '')) throw new HttpError(404, 'Not found.');

  if (area === 'moodle') {
    const body = method === 'POST' ? await readBody(request) : {};
    if (method === 'GET' && !id) return moodle.status();
    if (method === 'GET' && id === 'courses') return moodle.listMoodleCourses();
    if (method === 'POST' && id === 'login') return moodle.login(String(body.site || ''), String(body.username || ''), String(body.password || ''));
    if (method === 'POST' && id === 'logout') return moodle.logout().then(() => ({ ok: true }));
    if (method === 'POST' && id === 'sync') return startJob(`sync:${body.courseId}`, (report) => moodle.syncCourse(body.courseId, report));
    throw new HttpError(404, 'Not found.');
  }

  switch (route) {
    case 'GET courses': {
      const courses = await findCourses();
      return Promise.all(courses.map(async (course) => ({
        id: course.id, name: course.name, papers: (await coursePapers(course.id)).map(summary),
      })));
    }
    case 'GET courses/:id': return courseView(id);
    case 'POST courses/:id/role': {
      const { key, role } = await readBody(request);
      if (!ID.test(key || '') || !['exam', 'info', 'material', 'skip'].includes(role)) throw new HttpError(400, 'That file setting is not valid.');
      await saveRole(id, key, role);
      return { ok: true };
    }
    case 'POST courses/:id/note': {
      const { noteId, done } = await readBody(request);
      await crossOff(id, String(noteId || ''), Boolean(done));
      return { ok: true };
    }
    case 'POST courses/:id/recipe': return startJob(`recipe:${id}`, (report) => makeRecipe(id, report));
    case 'PUT courses/:id/recipe': {
      const recipe = cleanRecipe(await readBody(request));
      await writeJson(`courses/${id}/recipe.json`, recipe);
      return recipe;
    }
    case 'POST courses/:id/mock': {
      const { size } = await readBody(request);
      return startJob(`paper:${id}`, (report) => makeMock(id, size === 'full' ? 'full' : 'short', report));
    }
    case 'POST courses/:id/drill': return startJob(`paper:${id}`, (report) => makeDrill(id, report));
    case 'GET courses/:id/jobs': return ['recipe', 'paper'].map((kind) => jobs.get(running.get(`${kind}:${id}`))).filter((job) => job?.state === 'running');
    case 'GET papers/:id': {
      const paper = await readJson(`papers/${id}.json`);
      if (!paper) throw new HttpError(404, 'That paper was not found.');
      return forStudent(paper);
    }
    case 'PUT papers/:id/answers': {
      const { answers, unsure } = await readBody(request);
      const saved = await updateJson(`papers/${id}.json`, (paper) => {
        if (paper.status === 'marked') throw new HttpError(409, 'This paper is already marked.');
        const known = new Map(paper.questions.map((question) => [question.id, question]));
        const valid = Object.entries(answers || {}).filter(([key, value]) => {
          const question = known.get(key);
          return question && !paper.checked?.[key] && (question.type === 'mcq' ? Number.isInteger(value) : typeof value === 'string');
        });
        const locked = Object.entries(paper.answers).filter(([key]) => paper.checked?.[key]);
        return {
          ...paper,
          answers: Object.fromEntries([...valid, ...locked]),
          unsure: Object.fromEntries(Object.entries(unsure || {}).filter(([key, value]) => known.has(key) && value === true)),
          beganAt: paper.beganAt || new Date().toISOString(),
        };
      });
      return { ok: true, beganAt: saved.beganAt };
    }
    case 'POST papers/:id/check': {
      const { questionId } = await readBody(request);
      return startJob(`check:${id}:${questionId}`, (report) => checkQuestion(id, String(questionId || ''), report));
    }
    case 'POST papers/:id/mark': return startJob(`mark:${id}`, (report) => markPaper(id, report));
    case 'GET jobs/:id': {
      const job = jobs.get(id);
      if (!job) throw new HttpError(404, 'That job is gone, probably because the server restarted.');
      return job;
    }
    default: throw new HttpError(404, 'Not found.');
  }
}

async function serveFile(encoded, response) {
  let pathname;
  try {
    pathname = decodeURIComponent(encoded);
  } catch {
    throw new HttpError(404, 'Not found.');
  }
  const target = path.join(PUBLIC, pathname === '/' ? 'index.html' : path.normalize(pathname));
  if (!target.startsWith(PUBLIC + path.sep)) throw new HttpError(404, 'Not found.');
  let content;
  try {
    content = await fs.readFile(target);
  } catch {
    throw new HttpError(404, 'Not found.');
  }
  response.writeHead(200, {
    ...SAFE_HEADERS,
    'Content-Type': MIME[path.extname(target)] || 'application/octet-stream',
    'Cache-Control': 'no-cache',
    'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  });
  response.end(content);
}

const server = http.createServer(async (request, response) => {
  try {
    if (!HOSTS.has(request.headers.host)) throw new HttpError(403, 'This site only answers on localhost.');
    const { origin } = request.headers;
    if (origin && !ORIGINS.has(origin)) throw new HttpError(403, 'Blocked.');
    const { pathname } = new URL(request.url, `http://localhost:${PORT}`);
    if (pathname.startsWith('/api/') && ['cross-site', 'same-site'].includes(request.headers['sec-fetch-site'])) throw new HttpError(403, 'Blocked.');
    if (!pathname.startsWith('/api/')) return await serveFile(pathname, response);
    const result = await api(request.method, pathname.slice(5).split('/').filter(Boolean), request);
    response.writeHead(200, { ...SAFE_HEADERS, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    return response.end(JSON.stringify(result));
  } catch (error) {
    const status = error.status || 500;
    if (status === 500) console.error(error);
    response.writeHead(status, { ...SAFE_HEADERS, 'Content-Type': 'application/json' });
    return response.end(JSON.stringify({ error: error.message }));
  }
});

server.listen(PORT, '127.0.0.1', () => console.log(`Exam simulator is running at http://localhost:${PORT}`));
