import { spawn } from 'node:child_process';
import os from 'node:os';

const MODEL = process.env.EXAM_SIM_MODEL || 'claude-opus-5-6';
const TIMEOUT_MS = 20 * 60 * 1000;

function run(args, input) {
  const env = { ...process.env };
  delete env.CLAUDECODE;
  return new Promise((resolve, reject) => {
    const child = spawn('claude', args, { env, cwd: os.tmpdir(), stdio: ['pipe', 'pipe', 'pipe'] });
    const out = [];
    const err = [];
    const timer = setTimeout(() => {
      child.kill('SIGTERM');
      reject(new Error('Claude took longer than 20 minutes, so the request was stopped.'));
    }, TIMEOUT_MS);
    child.stdout.on('data', (chunk) => out.push(chunk));
    child.stderr.on('data', (chunk) => err.push(chunk));
    child.stdin.on('error', () => {});
    child.on('error', (error) => {
      clearTimeout(timer);
      reject(error.code === 'ENOENT' ? new Error('Claude Code is not installed or not on your PATH.') : error);
    });
    child.on('close', () => {
      clearTimeout(timer);
      resolve({ out: Buffer.concat(out).toString('utf8'), err: Buffer.concat(err).toString('utf8') });
    });
    child.stdin.end(input);
  });
}

export async function askClaude({ system, prompt, schema, effort = 'medium' }) {
  const args = [
    '-p', '--safe-mode', '--strict-mcp-config', '--no-session-persistence',
    '--tools', '',
    '--model', MODEL,
    '--effort', effort,
    '--system-prompt', system,
    '--output-format', 'json',
    '--json-schema', JSON.stringify(schema),
  ];
  let problem = '';
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const { out, err } = await run(args, prompt);
    let reply;
    try {
      reply = JSON.parse(out);
    } catch {
      throw new Error(`Claude Code did not answer: ${(err || out).trim().slice(0, 300) || 'no output'}`);
    }
    if (!reply.is_error && reply.structured_output) return reply.structured_output;
    problem = String(reply.result || reply.subtype || 'empty reply').slice(0, 300);
    if (reply.is_error && reply.api_error_status) break;
  }
  throw new Error(`Claude could not finish this: ${problem}`);
}
