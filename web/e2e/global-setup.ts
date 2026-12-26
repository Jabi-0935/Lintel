import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..', '..');
const BACKEND_DIR = path.join(REPO_ROOT, 'backend');

const MONGODB_URI = process.env.MONGODB_URI ?? 'mongodb://localhost:27017/?replicaSet=rs0';
const MONGODB_DB = process.env.E2E_MONGODB_DB ?? 'house_e2e_pw';
const MAILPIT_API = process.env.MAILPIT_API_URL ?? 'http://127.0.0.1:8025/api/v1';

function resolvePythonBin(): string {
  const winVenv = path.join(BACKEND_DIR, '.venv', 'Scripts', 'python.exe');
  if (fs.existsSync(winVenv)) return winVenv;
  const posixVenv = path.join(BACKEND_DIR, '.venv', 'bin', 'python');
  if (fs.existsSync(posixVenv)) return posixVenv;
  return 'python3';
}

export default async function globalSetup(): Promise<void> {
  const pyScript = `
import os
from pymongo import MongoClient
client = MongoClient(os.environ["MONGODB_URI"], serverSelectionTimeoutMS=5000)
db = client[os.environ["MONGODB_DB"]]
for name in db.list_collection_names():
    if not name.startswith("system."):
        db[name].delete_many({})
client.close()
print(f"Cleared E2E collections in {os.environ['MONGODB_DB']}")
`;

  const pyBin = resolvePythonBin();
  const res = spawnSync(pyBin, ['-c', pyScript], {
    cwd: BACKEND_DIR,
    env: {
      ...process.env,
      MONGODB_URI,
      MONGODB_DB,
    },
    stdio: 'inherit',
  });

  if (res.status !== 0) {
    throw new Error(`Failed to clean MongoDB E2E database ${MONGODB_DB}`);
  }

  try {
    await fetch(`${MAILPIT_API}/messages`, { method: 'DELETE' });
  } catch (err) {
    console.warn('Warning: Could not clear Mailpit messages before E2E run:', err);
  }
}

