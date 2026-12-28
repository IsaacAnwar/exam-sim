import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DATA = process.env.EXAM_SIM_DATA || path.join(ROOT, 'data');

export async function readJson(rel, fallback = null) {
  try {
    return JSON.parse(await fs.readFile(path.join(DATA, rel), 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return fallback;
    throw error;
  }
}

export async function writeJson(rel, value, mode = 0o600) {
  const target = path.join(DATA, rel);
  await fs.mkdir(path.dirname(target), { recursive: true, mode: 0o700 });
  const temp = `${target}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
  await fs.writeFile(temp, JSON.stringify(value, null, 2), { mode });
  await fs.rename(temp, target);
}

export async function listJson(rel) {
  try {
    const names = await fs.readdir(path.join(DATA, rel));
    return names.filter((name) => name.endsWith('.json')).map((name) => name.slice(0, -5));
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
}

const queues = new Map();

export function updateJson(rel, change) {
  const turn = (queues.get(rel) || Promise.resolve()).catch(() => {}).then(async () => {
    const value = await readJson(rel);
    if (!value) throw new Error('That was not found.');
    const next = await change(value);
    if (next) await writeJson(rel, next);
    return next || value;
  });
  queues.set(rel, turn);
  return turn;
}
