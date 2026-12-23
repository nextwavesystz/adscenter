import fs from 'fs';
import os from 'os';
import path from 'path';

export function isServerlessRuntime() {
  return Boolean(
    process.env.VERCEL ||
      process.env.VERCEL_ENV ||
      process.env.AWS_LAMBDA_FUNCTION_NAME ||
      process.env.LAMBDA_TASK_ROOT,
  );
}

export function getWritableDataDir() {
  if (isServerlessRuntime()) {
    return path.join(os.tmpdir(), 'adscenter-data');
  }
  return path.resolve(process.cwd(), '.data');
}

function getKvConfig() {
  const url =
    process.env.KV_REST_API_URL?.trim() ||
    process.env.UPSTASH_REDIS_REST_URL?.trim() ||
    '';
  const token =
    process.env.KV_REST_API_TOKEN?.trim() ||
    process.env.UPSTASH_REDIS_REST_TOKEN?.trim() ||
    '';
  if (!url || !token || !/^https:\/\//i.test(url)) return null;
  return { url: url.replace(/\/+$/, ''), token };
}

export function isSharedKvConfigured() {
  return Boolean(getKvConfig());
}

export async function kvGetJson(key) {
  const cfg = getKvConfig();
  if (!cfg) return null;
  try {
    const res = await fetch(`${cfg.url}/get/${encodeURIComponent(key)}`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${cfg.token}` },
    });
    if (!res.ok) return null;
    const json = await res.json().catch(() => null);
    if (!json || json.result === null || json.result === undefined) return null;
    let parsed = json.result;
    for (let i = 0; i < 2 && typeof parsed === 'string'; i += 1) {
      try {
        parsed = JSON.parse(parsed);
      } catch {
        break;
      }
    }
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

export async function kvSetJson(key, value) {
  const cfg = getKvConfig();
  if (!cfg) return false;
  try {
    const serialized = JSON.stringify(value);
    const res = await fetch(`${cfg.url}/set/${encodeURIComponent(key)}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cfg.token}`,
        'Content-Type': 'application/json',
      },
      body: serialized,
    });
    return res.ok;
  } catch {
    return false;
  }
}

export function safeReadJsonFile(filePath) {
  try {
    if (!fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath, 'utf8');
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export function safeWriteJsonFile(filePath, value) {
  try {
    const dir = path.dirname(filePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    fs.writeFileSync(filePath, JSON.stringify(value, null, 2), { mode: 0o600 });
    return true;
  } catch {
    return false;
  }
}
