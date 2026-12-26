import { spawn, spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const WEB_DIR = path.resolve(__dirname, '..');

const API_HOST = process.env.E2E_API_HOST ?? '127.0.0.1';
const API_PORT = process.env.E2E_API_PORT ?? '8001';
const WEB_HOST = process.env.E2E_WEB_HOST ?? '127.0.0.1';
const WEB_PORT = process.env.E2E_WEB_PORT ?? '4173';

const viteBin = path.join(WEB_DIR, 'node_modules', 'vite', 'bin', 'vite.js');

const buildEnv = {
  ...process.env,
  VITE_MOCK_API: '0',
  VITE_API_BASE_URL: `http://${API_HOST}:${API_PORT}/api/v1`,
  VITE_SENTRY_DSN: '',
};

console.log(
  `[e2e-web] Building production bundle with VITE_MOCK_API=0 and VITE_API_BASE_URL=${buildEnv.VITE_API_BASE_URL}...`
);
const buildResult = spawnSync(process.execPath, [viteBin, 'build'], {
  cwd: WEB_DIR,
  env: buildEnv,
  stdio: 'inherit',
});

if (buildResult.status !== 0) {
  process.exit(buildResult.status ?? 1);
}

console.log(`[e2e-web] Starting vite preview on http://${WEB_HOST}:${WEB_PORT}...`);
const preview = spawn(
  process.execPath,
  [viteBin, 'preview', '--host', WEB_HOST, '--port', WEB_PORT, '--strictPort'],
  {
    cwd: WEB_DIR,
    env: buildEnv,
    stdio: 'inherit',
  }
);

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    preview.kill(signal);
  });
}

preview.on('exit', (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal);
    return;
  }
  process.exit(code ?? 0);
});
