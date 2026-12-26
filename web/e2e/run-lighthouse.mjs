import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const WEB_DIR = path.resolve(__dirname, '..');

const API_HOST = '127.0.0.1';
const API_PORT = process.env.LH_API_PORT ?? '8002';
const WEB_HOST = '127.0.0.1';
const WEB_PORT = process.env.LH_WEB_PORT ?? '5174';
const CDP_PORT = Number(process.env.LH_CDP_PORT ?? '9229');

const API_BASE = `http://${API_HOST}:${API_PORT}/api/v1`;
const WEB_BASE = `http://${WEB_HOST}:${WEB_PORT}`;

async function waitForHttpOk(url, timeoutMs = 60_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // Retry until ready
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

async function apiPost(pathName, token, body) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${API_BASE}${pathName}`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    throw new Error(`POST ${pathName} failed (${res.status}): ${await res.text()}`);
  }
  return res.json();
}

function runLighthouseCli(targetUrl, outJsonPath) {
  const args = [
    '--yes',
    'lighthouse',
    targetUrl,
    `--port=${CDP_PORT}`,
    '--disable-storage-reset',
    '--form-factor=mobile',
    '--screenEmulation.mobile=true',
    '--only-categories=performance,accessibility',
    '--output=json',
    `--output-path=${outJsonPath}`,
    '--quiet',
  ];
  const res =
    process.platform === 'win32'
      ? spawnSync('cmd.exe', ['/c', 'npx', ...args], {
          cwd: WEB_DIR,
          stdio: 'inherit',
        })
      : spawnSync('npx', args, {
          cwd: WEB_DIR,
          stdio: 'inherit',
        });

  if (res.status !== 0) {
    throw new Error(`Lighthouse CLI failed for ${targetUrl} with exit code ${res.status}`);
  }
  return JSON.parse(fs.readFileSync(outJsonPath, 'utf8'));
}

async function main() {
  const tmpProfileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'house-lh-profile-'));
  const tmpReportDir = fs.mkdtempSync(path.join(os.tmpdir(), 'house-lh-reports-'));
  const chromePath = chromium.executablePath();

  const backendProc = spawn(process.execPath, [path.join(__dirname, 'run-backend.mjs')], {
    cwd: WEB_DIR,
    env: {
      ...process.env,
      E2E_API_HOST: API_HOST,
      E2E_API_PORT: API_PORT,
      E2E_WEB_PORT: WEB_PORT,
      E2E_MONGODB_DB: 'house_e2e_lh',
      CORS_ORIGINS: `http://127.0.0.1:${WEB_PORT},http://localhost:${WEB_PORT}`,
      WEB_BASE_URL: WEB_BASE,
    },
    stdio: 'pipe',
  });

  const webProc = spawn(process.execPath, [path.join(__dirname, 'run-web.mjs')], {
    cwd: WEB_DIR,
    env: {
      ...process.env,
      E2E_API_HOST: API_HOST,
      E2E_API_PORT: API_PORT,
      E2E_WEB_HOST: WEB_HOST,
      E2E_WEB_PORT: WEB_PORT,
    },
    stdio: 'pipe',
  });

  let chromeProc = null;

  try {
    console.log('[lighthouse] Waiting for backend and preview servers...');
    await waitForHttpOk(`${API_BASE}/health`, 60_000);
    await waitForHttpOk(WEB_BASE, 90_000);

    // Seed realistic owner + property + flats + tenant + tenancy + charge via API
    const runTag = Date.now().toString(36);
    const email = `lh-${runTag}@example.com`;
    const password = 'HouseLh#2026!';
    const auth = await apiPost('/auth/register', null, {
      name: 'Lighthouse Owner',
      email,
      phone: '+919845099887',
      password,
    });
    const token = auth.access_token;

    const prop = await apiPost('/properties', token, {
      name: 'Lighthouse Residency',
      type: 'apartment_building',
      address_line: '100 Feet Road, Indiranagar',
      city: 'Bengaluru',
      state: 'Karnataka',
      pincode: '560038',
    });
    const unit = await apiPost(`/properties/${prop.id}/units`, token, {
      name: 'Flat 101',
      listed_rent_paise: 1800000,
    });
    await apiPost(`/properties/${prop.id}/units`, token, {
      name: 'Flat 102',
      listed_rent_paise: 1800000,
    });
    const tenant = await apiPost('/tenants', token, {
      full_name: 'Rohan Kulkarni',
      phone: '+919876543210',
    });

    const today = new Date().toISOString().slice(0, 10);
    const tenancy = await apiPost('/tenancies', token, {
      unit_id: unit.id,
      tenant_id: tenant.id,
      start_date: today,
      agreed_rent_paise: 1800000,
      billing_day: Math.min(28, Number(today.slice(8, 10)) || 1),
      grace_days: 5,
      first_period_mode: 'full',
      deposit_amount_paise: 3600000,
    });

    // Launch standalone Chromium with remote debugging port
    chromeProc = spawn(
      chromePath,
      [
        '--headless=new',
        `--remote-debugging-port=${CDP_PORT}`,
        `--user-data-dir=${tmpProfileDir}`,
        '--no-first-run',
        '--no-default-browser-check',
        '--no-sandbox',
        '--disable-gpu',
      ],
      { stdio: 'ignore' }
    );

    await waitForHttpOk(`http://127.0.0.1:${CDP_PORT}/json/version`, 30_000);

    // Connect Playwright over CDP to sign in inside the browser's default context, then disconnect
    const cdpBrowser = await chromium.connectOverCDP(`http://127.0.0.1:${CDP_PORT}`);
    const defaultContext = cdpBrowser.contexts()[0];
    const page = defaultContext.pages()[0] ?? (await defaultContext.newPage());
    await page.goto(`${WEB_BASE}/login`);
    await page.getByLabel('Email').fill(email);
    await page.getByLabel('Password', { exact: true }).fill(password);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.waitForURL(`${WEB_BASE}/`);
    await page.getByTestId('hero-collection-card').waitFor({ state: 'visible', timeout: 15_000 });
    await page.close();
    await cdpBrowser.close();

    const targets = [
      { name: 'Home', url: `${WEB_BASE}/`, file: 'home.json' },
      { name: 'Money', url: `${WEB_BASE}/money`, file: 'money.json' },
      {
        name: 'Ledger',
        url: `${WEB_BASE}/tenancies/${tenancy.id}/ledger`,
        file: 'ledger.json',
      },
    ];

    const results = [];
    for (const target of targets) {
      console.log(`[lighthouse] Auditing ${target.name} (${target.url})...`);
      const reportPath = path.join(tmpReportDir, target.file);
      const lhr = runLighthouseCli(target.url, reportPath);
      const perf = Math.round((lhr.categories?.performance?.score ?? 0) * 100);
      const a11y = Math.round((lhr.categories?.accessibility?.score ?? 0) * 100);
      const finalUrl = lhr.finalDisplayedUrl ?? lhr.finalUrl ?? '';
      results.push({ name: target.name, url: target.url, finalUrl, perf, a11y });

      if (finalUrl.includes('/login')) {
        throw new Error(`Lighthouse was redirected to /login for ${target.name}: ${finalUrl}`);
      }
      if (perf < 90 || a11y < 90) {
        throw new Error(
          `Lighthouse threshold failed on ${target.name}: Performance=${perf}, Accessibility=${a11y} (required >= 90)`
        );
      }
    }

    console.log('\n=== Mobile Lighthouse Results (Threshold >= 90) ===');
    for (const r of results) {
      console.log(
        `  ${r.name.padEnd(8)} | Performance: ${String(r.perf).padStart(3)} | Accessibility: ${String(r.a11y).padStart(3)} | URL: ${r.finalUrl}`
      );
    }
    console.log('PASS: All Mobile Lighthouse scores >= 90.\n');
  } finally {
    if (chromeProc) {
      chromeProc.kill();
    }
    backendProc.kill();
    webProc.kill();
    await new Promise((r) => setTimeout(r, 400));
    try {
      fs.rmSync(tmpProfileDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    } catch {
      // Ignore Windows file-lock leftovers in OS temp dir
    }
    try {
      fs.rmSync(tmpReportDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    } catch {
      // Ignore Windows file-lock leftovers in OS temp dir
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
