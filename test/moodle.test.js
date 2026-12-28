import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';

const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'exam-sim-'));
process.env.EXAM_SIM_DATA = folder;
const { isOwnFile, login } = await import('../lib/moodle.js');
const realFetch = globalThis.fetch;

after(async () => {
  globalThis.fetch = realFetch;
  await fs.rm(folder, { recursive: true, force: true });
});

test('the token is only sent to files on the same https site', () => {
  const site = 'https://moodle.example.edu/campus';
  assert.ok(isOwnFile('https://moodle.example.edu/webservice/pluginfile.php/1/a.pdf', site));
  for (const address of ['http://moodle.example.edu/a.pdf', 'https://evil.example/a.pdf', 'https://moodle.example.edu:8443/a.pdf', 'https://moodle.example.edu@evil.example/a.pdf', 'nope', undefined]) {
    assert.ok(!isOwnFile(address, site), String(address));
  }
});

test('a password is never sent over http or to a redirect', async () => {
  const calls = [];
  globalThis.fetch = async (url, options) => {
    calls.push({ url: String(url), redirect: options.redirect });
    return new Response(null, { status: 307, headers: { location: 'https://evil.example/' } });
  };
  await assert.rejects(login('http://moodle.example.edu', 'student', 'x'), /https/);
  assert.equal(calls.length, 0);
  await assert.rejects(login('https://moodle.example.edu', 'student', 'x'), /another address/);
  assert.deepEqual(calls, [{ url: 'https://moodle.example.edu/login/token.php', redirect: 'manual' }]);
});

test('logging in saves the token privately and never the password', async () => {
  globalThis.fetch = async (url) => Response.json(String(url).endsWith('token.php') ? { token: 'sample-token' } : { userid: 1, fullname: 'Sample Student' });
  await login('https://moodle.example.edu', 'student', 'sample-password');
  const saved = await fs.readFile(path.join(folder, 'moodle.json'), 'utf8');
  assert.match(saved, /sample-token/);
  for (const name of await fs.readdir(folder)) assert.doesNotMatch(await fs.readFile(path.join(folder, name), 'utf8'), /sample-password/);
  assert.equal((await fs.stat(path.join(folder, 'moodle.json'))).mode & 0o777, 0o600);
});
