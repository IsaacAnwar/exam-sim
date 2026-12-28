import fs from 'node:fs/promises';
import path from 'node:path';
import { DATA, readJson, writeJson } from './store.js';

const WANTED = /\.(pdf|pptx|docx|ipynb)$/i;
const MAX_BYTES = 80 * 1024 * 1024;

async function post(url, body, timeout) {
  const response = await fetch(url, { method: 'POST', body, redirect: 'manual', signal: AbortSignal.timeout(timeout) });
  if (response.type === 'opaqueredirect' || (response.status >= 300 && response.status < 400)) {
    throw new Error('Moodle tried to send this request to another address, so it was stopped. Use the exact address you see after opening Moodle in your browser.');
  }
  return response;
}

async function readLimited(response) {
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > MAX_BYTES) throw new Error('too large');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

export function isOwnFile(address, site) {
  try {
    const url = new URL(address);
    return url.protocol === 'https:' && url.origin === new URL(site).origin;
  } catch {
    return false;
  }
}

function flatten(value, prefix, out = new URLSearchParams()) {
  for (const [name, item] of Object.entries(value)) {
    const key = prefix ? `${prefix}[${name}]` : name;
    if (item && typeof item === 'object') flatten(item, key, out);
    else if (item !== undefined && item !== null) out.append(key, String(item));
  }
  return out;
}

async function call({ site, token }, name, args = {}) {
  const body = flatten({ wstoken: token, wsfunction: name, moodlewsrestformat: 'json', ...args });
  const response = await post(`${site}/webservice/rest/server.php`, body, 30000);
  if (!response.ok) throw new Error(`Moodle answered with HTTP ${response.status}.`);
  const data = await response.json();
  if (data?.exception) {
    if (data.errorcode === 'invalidtoken') throw new Error('Your Moodle login has expired. Log in again.');
    throw new Error(`Moodle said: ${data.message}`);
  }
  return data;
}

export async function login(address, username, password) {
  const url = new URL(/^https?:/i.test(address) ? address : `https://${address}`);
  if (url.protocol !== 'https:') throw new Error('The Moodle address must start with https://.');
  const site = `${url.origin}${url.pathname}`.replace(/\/+$/, '');
  const body = new URLSearchParams({ username, password, service: 'moodle_mobile_app' });
  const response = await post(`${site}/login/token.php`, body, 30000);
  let data;
  try {
    data = await response.json();
  } catch {
    throw new Error('That address did not answer like a Moodle site.');
  }
  if (!data.token) throw new Error(data.error || 'Moodle did not accept that login.');
  const info = await call({ site, token: data.token }, 'core_webservice_get_site_info');
  await writeJson('moodle.json', { site, token: data.token, userid: info.userid, name: info.fullname });
  await writeJson('settings.json', { ...await readJson('settings.json', {}), moodleSite: site });
  return { name: info.fullname, site };
}

export async function status() {
  const account = await readJson('moodle.json');
  if (account) return { connected: true, name: account.name, site: account.site };
  const { moodleSite = '' } = await readJson('settings.json', {});
  return { connected: false, site: moodleSite };
}

export async function logout() {
  await fs.rm(path.join(DATA, 'moodle.json'), { force: true });
}

async function account() {
  const saved = await readJson('moodle.json');
  if (!saved) throw new Error('Log in to Moodle first.');
  return saved;
}

const safeName = (name) => name.replace(/&amp;/g, '&').replace(/[/\\:*?"<>|\0]/g, '-').replace(/\s+/g, '_').replace(/^\.+/, '').slice(0, 140);

export async function listMoodleCourses() {
  const me = await account();
  const courses = await call(me, 'core_enrol_get_users_courses', { userid: me.userid });
  return courses.map((course) => ({ id: course.id, name: course.fullname.replace(/&amp;/g, '&').trim(), start: course.startdate }))
    .sort((a, b) => b.start - a.start);
}

export async function syncCourse(courseId, report) {
  const me = await account();
  const course = (await listMoodleCourses()).find((item) => item.id === Number(courseId));
  if (!course) throw new Error('You are not enrolled in that course.');
  const sections = await call(me, 'core_course_get_contents', { courseid: course.id });
  const files = sections.flatMap((section) => section.modules || [])
    .flatMap((module) => (module.contents || []).map((item) => ({ ...item, folder: safeName(module.name || 'files') })))
    .filter((item) => item.type === 'file' && WANTED.test(item.filename || ''));
  const base = path.join(DATA, 'moodle', safeName(course.name));
  const failed = [];
  let done = 0;
  for (const item of files) {
    report(`Downloading file ${done + 1} of ${files.length}`);
    done += 1;
    if (!isOwnFile(item.fileurl, me.site)) continue;
    const target = path.join(base, item.folder, safeName(item.filename));
    const known = await fs.stat(target).catch(() => null);
    if (known && known.mtimeMs >= (item.timemodified || 0) * 1000) continue;
    try {
      const response = await post(item.fileurl, new URLSearchParams({ token: me.token }), 120000);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      if (/json/.test(response.headers.get('content-type') || '')) throw new Error('refused');
      const bytes = await readLimited(response);
      await fs.mkdir(path.dirname(target), { recursive: true, mode: 0o700 });
      await fs.writeFile(target, bytes, { mode: 0o600 });
    } catch {
      failed.push(item.filename);
    }
  }
  return { name: course.name, files: files.length, failed };
}
