// Builds the static site for deployment: copies site/ to --out, placing the pages under <out>/shop-prospect-diagnosis/
// (the product page base, served by the route <siteRouteHost>/shop-prospect-diagnosis/* from operator.json). _headers goes to <out>/_headers
// because Workers Static Assets reads it only at the assets root.
// Usage: node scripts/build-site.mjs --out <dir>
// Never deletes files: a stale output directory is an explicit error (SITE_OUT_STALE).
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SOURCE_DIR = join(ROOT, 'site');
const BASE_DIR = 'shop-prospect-diagnosis';
const ROOT_FILES = new Set(['_headers']);

class BuildError extends Error {
  constructor(code, reason) {
    super(reason);
    this.code = code;
  }
}

function parseArgs(argv) {
  const args = { out: undefined };
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    if (flag !== '--out') throw new BuildError('SITE_ARGUMENT_UNKNOWN', `unknown argument ${flag}`);
    i += 1;
    args.out = argv[i];
  }
  return args;
}

function listFiles(root) {
  const out = [];
  for (const name of readdirSync(root)) {
    const path = join(root, name);
    if (statSync(path).isDirectory()) out.push(...listFiles(path));
    else out.push(path);
  }
  return out;
}

function posixRelative(root, file) {
  return relative(root, file).split('\\').join('/');
}

function targetOf(name) {
  return ROOT_FILES.has(name) ? name : `${BASE_DIR}/${name}`;
}

function build(args) {
  if (args.out === undefined || args.out === '') throw new BuildError('SITE_OUT_MISSING', '--out is required');
  const out = resolve(args.out);
  const sources = listFiles(SOURCE_DIR).map((file) => posixRelative(SOURCE_DIR, file));
  const produced = new Set(sources.map(targetOf));
  if (existsSync(out)) {
    const stale = listFiles(out)
      .map((file) => posixRelative(out, file))
      .filter((file) => !produced.has(file));
    if (stale.length > 0) {
      throw new BuildError('SITE_OUT_STALE', `${out} has files not produced from site/: ${stale.join(', ')} (move them to DELETE/ or use a new --out)`);
    }
  }
  for (const name of sources) {
    const target = join(out, targetOf(name));
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, readFileSync(join(SOURCE_DIR, name)));
  }
  return `site built: ${sources.length} files -> ${args.out} (base /${BASE_DIR}/)`;
}

function main() {
  try {
    console.log(build(parseArgs(process.argv.slice(2))));
  } catch (error) {
    if (!(error instanceof BuildError)) throw error;
    console.error(`build-site: ${error.code}: ${error.message}`);
    process.exit(1);
  }
}

main();
