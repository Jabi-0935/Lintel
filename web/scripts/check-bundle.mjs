import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const WEB_ROOT = path.resolve(__dirname, '..');
const DIST_DIR = path.join(WEB_ROOT, 'dist');
const INDEX_HTML_PATH = path.join(DIST_DIR, 'index.html');
const BUDGET_BYTES = 250 * 1024; // 250 KB gzipped

function formatKB(bytes) {
  return `${(bytes / 1024).toFixed(2)} KB`;
}

function extractAttribute(tag, attrName) {
  const regex = new RegExp(`\\b${attrName}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i');
  const match = tag.match(regex);
  return match ? (match[1] ?? match[2] ?? match[3] ?? '') : '';
}

function extractInitialEntryAssets(html) {
  const entries = new Set();

  // <script type="module" ... src="...">
  const scriptTags = html.match(/<script\b[^>]*>/gi) ?? [];
  for (const tag of scriptTags) {
    const type = extractAttribute(tag, 'type').toLowerCase();
    const src = extractAttribute(tag, 'src');
    if (type === 'module' && src && src.endsWith('.js')) {
      entries.add(src);
    }
  }

  // <link rel="modulepreload" ... href="...">
  const linkTags = html.match(/<link\b[^>]*>/gi) ?? [];
  for (const tag of linkTags) {
    const rel = extractAttribute(tag, 'rel').toLowerCase();
    const href = extractAttribute(tag, 'href');
    if (rel === 'modulepreload' && href && href.endsWith('.js')) {
      entries.add(href);
    }
  }

  return Array.from(entries);
}

function main() {
  if (!fs.existsSync(INDEX_HTML_PATH)) {
    console.error(`ERROR: Missing build output at ${INDEX_HTML_PATH}. Run "pnpm build" first.`);
    process.exit(1);
  }

  const html = fs.readFileSync(INDEX_HTML_PATH, 'utf8');
  const initialAssetRefs = extractInitialEntryAssets(html);

  if (initialAssetRefs.length === 0) {
    console.error('ERROR: No initial entry <script type="module"> JS chunks found in dist/index.html.');
    process.exit(1);
  }

  const initialRows = [];
  let totalRawBytes = 0;
  let totalGzipBytes = 0;
  const initialBasenames = new Set();

  for (const ref of initialAssetRefs) {
    const relPath = ref.replace(/^\/+/, '');
    const fullPath = path.resolve(DIST_DIR, relPath);
    if (!fullPath.startsWith(DIST_DIR) || !fs.existsSync(fullPath)) {
      console.error(`ERROR: Referenced initial entry chunk not found: ${ref} (${fullPath})`);
      process.exit(1);
    }
    const buf = fs.readFileSync(fullPath);
    const gzBytes = zlib.gzipSync(buf, { level: 9 }).length;
    totalRawBytes += buf.length;
    totalGzipBytes += gzBytes;
    initialBasenames.add(path.basename(fullPath));
    initialRows.push({
      file: relPath,
      rawBytes: buf.length,
      gzBytes,
    });
  }

  initialRows.sort((a, b) => b.gzBytes - a.gzBytes);

  console.log('\n=== Initial Entry JS Bundle Budget Check ===');
  console.log(`Budget: ${formatKB(BUDGET_BYTES)} (${BUDGET_BYTES.toLocaleString()} bytes) gzipped\n`);
  console.log('Initial entry chunks loaded on / (before lazy routes):');
  for (const row of initialRows) {
    const pct = ((row.gzBytes / BUDGET_BYTES) * 100).toFixed(1);
    console.log(
      `  - ${row.file.padEnd(42)} raw: ${formatKB(row.rawBytes).padStart(9)} | gz: ${formatKB(row.gzBytes).padStart(9)} (${pct}%)`
    );
  }

  const totalPct = ((totalGzipBytes / BUDGET_BYTES) * 100).toFixed(1);
  console.log('--------------------------------------------------------------------------');
  console.log(
    `Total initial entry JS: ${formatKB(totalRawBytes)} raw | ${formatKB(totalGzipBytes)} (${totalGzipBytes.toLocaleString()} bytes) gzipped (${totalPct}% of budget)`
  );

  // Also summarize lazy chunks for visibility
  const assetsDir = path.join(DIST_DIR, 'assets');
  if (fs.existsSync(assetsDir)) {
    const lazyJs = fs
      .readdirSync(assetsDir)
      .filter((name) => name.endsWith('.js') && !initialBasenames.has(name))
      .map((name) => {
        const buf = fs.readFileSync(path.join(assetsDir, name));
        return {
          name,
          rawBytes: buf.length,
          gzBytes: zlib.gzipSync(buf, { level: 9 }).length,
        };
      })
      .sort((a, b) => b.gzBytes - a.gzBytes);

    if (lazyJs.length > 0) {
      console.log(`\nLazy route/async chunks (${lazyJs.length} files, top 5 by gzip):`);
      for (const chunk of lazyJs.slice(0, 5)) {
        console.log(
          `  - assets/${chunk.name.padEnd(35)} raw: ${formatKB(chunk.rawBytes).padStart(9)} | gz: ${formatKB(chunk.gzBytes).padStart(9)}`
        );
      }
    }
  }

  if (totalGzipBytes >= BUDGET_BYTES) {
    const overBytes = totalGzipBytes - BUDGET_BYTES;
    console.error(
      `\nFAIL: Initial entry JS (${formatKB(totalGzipBytes)}) exceeds budget (${formatKB(BUDGET_BYTES)}) by ${formatKB(overBytes)} (${overBytes.toLocaleString()} bytes).`
    );
    process.exit(1);
  }

  const headroom = BUDGET_BYTES - totalGzipBytes;
  console.log(
    `\nPASS: Initial entry JS is under budget with ${formatKB(headroom)} (${headroom.toLocaleString()} bytes) headroom.\n`
  );
}

main();
