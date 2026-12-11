// Builds the static site for deployment: copies site/ to --out and points the sign-in link at the app.
// Usage: node scripts/build-site.mjs --out <dir> ([--app-origin <origin>] | --dev [--app-origin <origin>])
// Without --app-origin (and without --dev) the origin is read from the SITE_APP_ORIGIN environment variable.
// Never deletes files: a stale output directory is an explicit error (SITE_OUT_STALE).
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SOURCE_DIR = join(ROOT, 'site');
const MARKER = 'href="/app-sign-in"';
const SIGN_IN_PATH = '/login';

class BuildError extends Error {
  constructor(code, reason) {
    super(reason);
    this.code = code;
  }
}

function parseArgs(argv) {
  const args = { out: undefined, appOrigin: undefined, dev: false };
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    if (flag === '--dev') args.dev = true;
    else if (flag === '--out' || flag === '--app-origin') {
      i += 1;
      if (flag === '--out') args.out = argv[i];
      else args.appOrigin = argv[i];
    }
    else throw new BuildError('SITE_ARGUMENT_UNKNOWN', `unknown argument ${flag}`);
  }
  return args;
}

function resolveOrigin(args, env) {
  let raw = args.appOrigin;
  if (raw === undefined && !args.dev) raw = env.SITE_APP_ORIGIN;
  if (raw === undefined || raw === '') {
    if (!args.dev) throw new BuildError('SITE_APP_ORIGIN_MISSING', 'set SITE_APP_ORIGIN or pass --app-origin');
    raw = JSON.parse(readFileSync(join(ROOT, 'config/site.json'), 'utf8')).devAppOrigin;
  }
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new BuildError('SITE_APP_ORIGIN_INVALID', 'not a URL');
  }
  const secure = url.protocol === 'https:' || (args.dev && url.protocol === 'http:');
  if (!secure || url.origin !== raw.replace(/\/+$/, '')) {
    throw new BuildError('SITE_APP_ORIGIN_INVALID', 'must be a bare https origin (http only with --dev)');
  }
  return url.origin;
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

function build(args, env) {
  if (args.out === undefined || args.out === '') throw new BuildError('SITE_OUT_MISSING', '--out is required');
  const origin = resolveOrigin(args, env);
  const out = resolve(args.out);
  const sources = listFiles(SOURCE_DIR).map((file) => relative(SOURCE_DIR, file));
  const produced = new Set(sources);
  if (existsSync(out)) {
    const stale = listFiles(out)
      .map((file) => relative(out, file))
      .filter((file) => !produced.has(file));
    if (stale.length > 0) {
      throw new BuildError('SITE_OUT_STALE', `${out} has files not produced from site/: ${stale.join(', ')} (move them to DELETE/ or use a new --out)`);
    }
  }
  let markers = 0;
  let indexMarkers = 0;
  const outputs = [];
  for (const name of sources) {
    const bytes = readFileSync(join(SOURCE_DIR, name));
    let data = bytes;
    if (name.endsWith('.html')) {
      const text = bytes.toString('utf8');
      const count = text.split(MARKER).length - 1;
      markers += count;
      if (name === 'index.html') indexMarkers = count;
      data = Buffer.from(text.split(MARKER).join(`href="${origin}${SIGN_IN_PATH}"`), 'utf8');
    }
    outputs.push([name, data]);
  }
  if (indexMarkers < 1) throw new BuildError('SITE_APP_LINK_MARKER_MISSING', `index.html has no ${MARKER}`);
  for (const [name, data] of outputs) {
    const target = join(out, name);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, data);
  }
  return `site built: ${outputs.length} files -> ${args.out} (app origin ${origin}, ${markers} sign-in link)`;
}

function main() {
  try {
    console.log(build(parseArgs(process.argv.slice(2)), process.env));
  } catch (error) {
    if (!(error instanceof BuildError)) throw error;
    console.error(`build-site: ${error.code}: ${error.message}`);
    process.exit(1);
  }
}

main();
