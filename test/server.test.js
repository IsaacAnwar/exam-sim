import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test, { after, before } from 'node:test';
import { fileURLToPath } from 'node:url';

const PORT = 45871;
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let folder;
let server;

function ask(target, { method = 'GET', headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const request = http.request({ host: '127.0.0.1', port: PORT, path: target, method, headers: { host: `localhost:${PORT}`, ...headers } }, (response) => {
      let text = '';
      response.on('data', (chunk) => { text += chunk; });
      response.on('end', () => resolve({ status: response.statusCode, headers: response.headers, text }));
    });
    request.on('error', reject);
    request.end(body);
  });
}

before(async () => {
  folder = await fs.mkdtemp(path.join(os.tmpdir(), 'exam-sim-'));
  server = spawn(process.execPath, ['server.js'], { cwd: root, env: { ...process.env, PORT: String(PORT), EXAM_SIM_DATA: folder, EXAM_SIM_ROOTS: folder }, stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise((resolve) => { server.stdout.once('data', resolve); });
});

after(async () => {
  server.kill();
  await fs.rm(folder, { recursive: true, force: true });
});

test('the site works from its own address', async () => {
  const page = await ask('/');
  assert.equal(page.status, 200);
  assert.match(page.headers['content-security-policy'], /default-src 'self'/);
  assert.equal(page.headers['x-content-type-options'], 'nosniff');
  assert.equal((await ask('/api/courses', { headers: { origin: `http://localhost:${PORT}`, 'sec-fetch-site': 'same-origin' } })).status, 200);
});

test('other websites are blocked', async () => {
  assert.equal((await ask('/api/courses', { headers: { host: 'evil.example' } })).status, 403);
  for (const origin of ['https://evil.example', 'null', 'http://localhost:1', `https://localhost:${PORT}`]) {
    assert.equal((await ask('/api/moodle/logout', { method: 'POST', headers: { origin }, body: '{}' })).status, 403, origin);
  }
  assert.equal((await ask('/api/courses', { headers: { 'sec-fetch-site': 'cross-site' } })).status, 403);
});

test('files outside the public folder are never served', async () => {
  for (const target of ['/../server.js', '/..%2fserver.js', '/%2e%2e/data/moodle.json', '/..%2f..%2f..%2fetc%2fpasswd', '/%', '/fonts%00', '/api/courses/..%2f..%2fmoodle', '/api/papers/..%2fmoodle']) {
    assert.equal((await ask(target)).status, 404, target);
  }
});

test('broken requests are refused', async () => {
  for (const body of ['nope', 'null', '5']) assert.equal((await ask('/api/moodle/login', { method: 'POST', body })).status, 400, body);
});
