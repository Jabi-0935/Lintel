import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..', '..');
const BACKEND_DIR = path.join(REPO_ROOT, 'backend');

const API_HOST = process.env.E2E_API_HOST ?? '127.0.0.1';
const API_PORT = process.env.E2E_API_PORT ?? '8001';
const WEB_PORT = process.env.E2E_WEB_PORT ?? '4173';
const MONGODB_DB = process.env.E2E_MONGODB_DB ?? 'house_e2e_pw';

function resolveBackendCommand() {
  const winVenvPython = path.join(BACKEND_DIR, '.venv', 'Scripts', 'python.exe');
  if (fs.existsSync(winVenvPython)) {
    return {
      command: winVenvPython,
      args: ['-m', 'uvicorn', 'app.main:app', '--host', API_HOST, '--port', API_PORT],
    };
  }
  const posixVenvPython = path.join(BACKEND_DIR, '.venv', 'bin', 'python');
  if (fs.existsSync(posixVenvPython)) {
    return {
      command: posixVenvPython,
      args: ['-m', 'uvicorn', 'app.main:app', '--host', API_HOST, '--port', API_PORT],
    };
  }
  return {
    command: 'uv',
    args: ['run', 'uvicorn', 'app.main:app', '--host', API_HOST, '--port', API_PORT],
  };
}

const { command, args } = resolveBackendCommand();

const env = {
  ...process.env,
  APP_ENV: process.env.APP_ENV ?? 'test',
  TZ_BUSINESS: process.env.TZ_BUSINESS ?? 'Asia/Kolkata',
  MONGODB_URI: process.env.MONGODB_URI ?? 'mongodb://localhost:27017/?replicaSet=rs0',
  MONGODB_DB,
  JWT_SECRET: process.env.JWT_SECRET ?? 'e2e-playwright-jwt-secret-min-32-chars-long',
  ID_ENCRYPTION_KEY:
    process.env.ID_ENCRYPTION_KEY ?? 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
  INTERNAL_JOB_SECRET: process.env.INTERNAL_JOB_SECRET ?? 'e2e-playwright-job-secret-1234',
  S3_ENDPOINT: process.env.S3_ENDPOINT ?? 'http://localhost:9000',
  S3_BUCKET: process.env.S3_BUCKET ?? 'house-docs',
  S3_ACCESS_KEY: process.env.S3_ACCESS_KEY ?? 'minioadmin',
  S3_SECRET_KEY: process.env.S3_SECRET_KEY ?? 'minioadmin123',
  S3_REGION: process.env.S3_REGION ?? 'auto',
  EMAIL_PROVIDER: process.env.EMAIL_PROVIDER ?? 'mailpit',
  SMTP_HOST: process.env.SMTP_HOST ?? 'localhost',
  SMTP_PORT: process.env.SMTP_PORT ?? '1025',
  CORS_ORIGINS:
    process.env.CORS_ORIGINS ??
    `http://localhost:${WEB_PORT},http://127.0.0.1:${WEB_PORT},http://localhost:4173,http://127.0.0.1:4173`,
  WEB_BASE_URL: process.env.WEB_BASE_URL ?? `http://127.0.0.1:${WEB_PORT}`,
  RATE_LIMIT_ENABLED: process.env.RATE_LIMIT_ENABLED ?? 'true',
  AUTH_RATE_LIMIT_MAX: process.env.AUTH_RATE_LIMIT_MAX ?? '40',
  AUTH_RATE_LIMIT_WINDOW_SEC: process.env.AUTH_RATE_LIMIT_WINDOW_SEC ?? '60',
  PYTHONUNBUFFERED: '1',
};

const child = spawn(command, args, {
  cwd: BACKEND_DIR,
  env,
  stdio: 'inherit',
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    child.kill(signal);
  });
}

child.on('exit', (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal);
    return;
  }
  process.exit(code ?? 0);
});
