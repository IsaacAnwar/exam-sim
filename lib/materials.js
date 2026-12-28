import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { DATA, readJson, writeJson } from './store.js';

const exec = promisify(execFile);
const TYPES = new Set(['.pdf', '.pptx', '.docx', '.ipynb', '.txt', '.md']);
const SYNCED = path.join(DATA, 'moodle');

async function roots() {
  if (process.env.EXAM_SIM_ROOTS) return process.env.EXAM_SIM_ROOTS.split(path.delimiter);
  const { folders = [] } = await readJson('settings.json', {});
  return [SYNCED, ...folders];
}

const keyOf = (name) => name.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '');

export function prettyName(folder) {
  return folder.replace(/_/g, ' ')
    .replace(/\s+Sec\s+[A-Z].*$/, '')
    .replace(/^\d{4}-\d{2}-?\s*/, '')
    .replace(/^([A-Z]{3,}-)+[A-Z]{3,}\s+/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function guessRole(relative) {
  const name = relative.replace(/[_-]+/g, ' ').toLowerCase();
  const base = path.basename(relative).replace(/[_-]+/g, ' ').toLowerCase();
  if (/student ?s? ?list|lista de|calendar|groups?\b|encuesta|survey|feedback ?questionnaire/.test(base)) return 'skip';
  if (/syllabus|guía docente|course guide/.test(base)) return 'info';
  if (/sample (questions|answers)|test questions|mock|previous exam|past exam|exam(?!ple)|mid ?term/.test(name)) return 'exam';
  if (/rubric|checkpoint|checklist|template|assignment|instructions|instrucciones|planning|planificaci/.test(base)) return 'skip';
  return 'material';
}

async function walk(dir, depth = 0) {
  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const found = [];
  for (const entry of entries) {
    if (entry.name.startsWith('.') || entry.name.startsWith('~$')) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory() && depth < 6) found.push(...await walk(full, depth + 1));
    else if (entry.isFile() && TYPES.has(path.extname(entry.name).toLowerCase())) found.push(full);
  }
  return found;
}

export async function findCourses() {
  const courses = new Map();
  for (const root of await roots()) {
    let entries;
    try {
      entries = await fs.readdir(root, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
      const id = keyOf(entry.name);
      if (!id) continue;
      const course = courses.get(id) || { id, name: prettyName(entry.name), folders: [] };
      course.folders.push(path.join(root, entry.name));
      courses.set(id, course);
    }
  }
  return [...courses.values()].sort((a, b) => a.name.localeCompare(b.name));
}

async function looseFiles() {
  const loose = new Map();
  for (const root of await roots()) {
    let entries = [];
    try {
      entries = await fs.readdir(root, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (entry.isFile()) loose.set(keyOf(entry.name), path.join(root, entry.name));
    }
  }
  return loose;
}

const stripXml = (xml) => xml
  .replace(/<\/(a:p|w:p)>/g, '\n')
  .replace(/<(w:tab|w:br|a:br)[^>]*\/>/g, ' ')
  .replace(/<[^>]+>/g, '')
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');

const limits = { maxBuffer: 64 * 1024 * 1024, timeout: 60000 };

async function readPages(file) {
  const type = path.extname(file).toLowerCase();
  if (type === '.pdf') {
    const { stdout } = await exec('pdftotext', ['-layout', file, '-'], limits);
    const pages = stdout.split('\f');
    if (pages.length > 1 && !pages.at(-1).trim()) pages.pop();
    return pages.map((page) => page.replace(/[ \t]{4,}/g, '   ').replace(/\n{3,}/g, '\n\n').trim());
  }
  if (type === '.pptx') {
    const { stdout: listing } = await exec('unzip', ['-Z1', file], limits);
    const slides = listing.split('\n').filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name))
      .sort((a, b) => Number(a.match(/\d+/)[0]) - Number(b.match(/\d+/)[0]));
    const pages = [];
    for (const slide of slides) {
      const { stdout } = await exec('unzip', ['-p', file, slide], limits);
      pages.push(stripXml(stdout).trim());
    }
    return pages;
  }
  if (type === '.docx') {
    const { stdout } = await exec('unzip', ['-p', file, 'word/document.xml'], limits);
    return [stripXml(stdout).trim()];
  }
  const text = await fs.readFile(file, 'utf8');
  if (type === '.ipynb') {
    const cells = JSON.parse(text).cells || [];
    return [cells.map((cell) => [].concat(cell.source).join('')).join('\n\n')];
  }
  return [text];
}

const countWords = (pages) => pages.join(' ').split(/\s+/).filter(Boolean).length;

async function extract(file) {
  const stat = await fs.stat(file);
  const hash = createHash('sha1').update(`${file}|${stat.size}|${stat.mtimeMs}`).digest('hex');
  const cached = await readJson(`text/${hash}.json`);
  if (cached) return cached;
  const pages = await readPages(file);
  const record = { pages, words: countWords(pages) };
  await writeJson(`text/${hash}.json`, record);
  return record;
}

async function pool(items, size, work) {
  const results = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: size }, async () => {
    while (next < items.length) {
      const index = next;
      next += 1;
      results[index] = await work(items[index]);
    }
  }));
  return results;
}

export async function loadCourse(id) {
  const course = (await findCourses()).find((item) => item.id === id);
  if (!course) return null;
  const roles = await readJson(`courses/${id}/roles.json`, {});
  const loose = await looseFiles();
  const groups = new Map();
  for (const folder of course.folders) {
    for (const file of await walk(folder)) {
      const key = keyOf(path.basename(file));
      const group = groups.get(key) || { key, name: path.basename(file), relative: path.relative(folder, file), candidates: [] };
      group.candidates.push(file);
      groups.set(key, group);
    }
  }
  const files = await pool([...groups.values()], 6, async (group) => {
    const candidates = [...group.candidates];
    if (loose.has(group.key)) candidates.push(loose.get(group.key));
    let text = null;
    for (const candidate of candidates) {
      try {
        text = await extract(candidate);
        break;
      } catch {
        text = null;
      }
    }
    const pages = text?.pages || [];
    return {
      key: group.key,
      name: group.name,
      role: roles[group.key] || guessRole(group.relative),
      readable: Boolean(text),
      pages,
      words: text?.words || 0,
      thin: Boolean(text) && text.words < pages.length * 12,
    };
  });
  const seen = new Set();
  const unique = files.filter((file) => {
    if (!file.readable || !file.words) return true;
    const print = createHash('sha1').update(file.pages.join('\f')).digest('hex');
    if (seen.has(print)) return false;
    seen.add(print);
    return true;
  });
  unique.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  return { id, name: course.name, files: unique };
}

export async function saveRole(id, key, role) {
  const roles = await readJson(`courses/${id}/roles.json`, {});
  roles[key] = role;
  await writeJson(`courses/${id}/roles.json`, roles);
}

export function bundle(files) {
  return files.map((file) => {
    const pages = file.pages.map((page, index) => `[page ${index + 1}]\n${page.replace(/<(\/?)file/gi, '($1file')}`).join('\n\n');
    return `<file name="${file.name.replace(/["<>]/g, "'")}">\n${pages}\n</file>`;
  }).join('\n\n');
}
