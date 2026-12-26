import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const OPENAPI_PATH = path.resolve(__dirname, '../../backend/openapi.json');
const OUT_PATH = path.resolve(__dirname, '../src/api/schema.d.ts');

function main() {
  if (!fs.existsSync(OPENAPI_PATH)) {
    console.warn(
      `[gen:api] ${OPENAPI_PATH} not found yet. Keeping bootstrap schema at ${OUT_PATH}.`
    );
    return;
  }

  const binName = process.platform === 'win32' ? 'openapi-typescript.cmd' : 'openapi-typescript';
  const localBin = path.resolve(__dirname, '../node_modules/.bin', binName);

  execFileSync(localBin, [OPENAPI_PATH, '-o', OUT_PATH, '--alphabetize'], {
    stdio: 'inherit',
  });
  console.log(`[gen:api] Generated ${path.relative(process.cwd(), OUT_PATH)}`);
}

main();
