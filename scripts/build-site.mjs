// Builds the static site for deployment: copies site/ to --out, placing the pages under <out>/shop-prospect-diagnosis/
// (the product page base, served by the route <siteRouteHost>/shop-prospect-diagnosis/* from operator.json). _headers goes to <out>/_headers
// because Workers Static Assets reads it only at the assets root.
// Usage: node scripts/build-site.mjs --out <dir>                       (production: the operator identity from operator.json)
//        node scripts/build-site.mjs --out <dir> --identity development (development and test: config/site-identity.dev.json)
// The identity placeholders ({{SITE_OPERATOR_NAME}} and the others) are replaced in every text file. A placeholder that is
// not known is an error (SITE_TOKEN_UNRESOLVED), and so is a missing or invalid identity value. Nothing is written
// before every file is prepared, so a failed build leaves the output directory as it was.
// Never deletes files: a stale output directory is an explicit error (SITE_OUT_STALE).
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  SiteIdentityError,
  identityFromDevelopment,
  identityFromOperator,
  substituteTokens,
  unresolvedTokens,
} from './site-identity.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SOURCE_DIR = join(ROOT, 'site');
const BASE_DIR = 'shop-prospect-diagnosis';
const ROOT_FILES = new Set(['_headers']);
const OPERATOR_FILE = join(ROOT, 'operator.json');
const DEVELOPMENT_FILE = join(ROOT, 'config/site-identity.dev.json');
const BINARY_FILE = /\.(png|jpe?g|gif|webp|ico|woff2?|ttf|otf|eot|pdf)$/i;

class BuildError extends Error {
  constructor(code, reason) {
    super(reason);
    this.code = code;
  }
}

function parseArgs(argv) {
  const args = { out: undefined, identity: 'operator' };
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    if (flag === '--identity') {
      i += 1;
      args.identity = argv[i];
      continue;
    }
    if (flag !== '--out') throw new BuildError('SITE_ARGUMENT_UNKNOWN', `unknown argument ${flag}`);
    i += 1;
    args.out = argv[i];
  }
  if (args.identity !== 'operator' && args.identity !== 'development') {
    throw new BuildError('SITE_ARGUMENT_UNKNOWN', '--identity takes operator (the default) or development');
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

/** Reads one JSON object. A byte order mark from Windows editors is removed first; any other invalid JSON is an error. */
function readJsonObject(file, code, what) {
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    throw new SiteIdentityError(code, `${what} is not valid JSON (save it as UTF-8 text)`);
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new SiteIdentityError(code, `${what} must hold one JSON object`);
  }
  return parsed;
}

/** The identity of this build. Production reads operator.json and needs every value; development uses the dev file. */
function identityOf(args) {
  if (args.identity === 'development') {
    if (!existsSync(DEVELOPMENT_FILE)) {
      throw new SiteIdentityError('SITE_IDENTITY_DEV_INVALID', 'config/site-identity.dev.json is missing');
    }
    const development = readJsonObject(DEVELOPMENT_FILE, 'SITE_IDENTITY_DEV_INVALID', 'config/site-identity.dev.json');
    return { mode: 'development', identity: identityFromDevelopment(development) };
  }
  if (!existsSync(OPERATOR_FILE)) {
    throw new SiteIdentityError(
      'SITE_IDENTITY_OPERATOR_MISSING',
      'operator.json is missing: copy scripts/operator.example.json to operator.json and fill in the siteOperatorName, siteContactEmail, siteOperatorUrl and siteSourceUrl values (README, Production deployment, steps 2 and 10). For a development build, pass --identity development',
    );
  }
  const operator = readJsonObject(OPERATOR_FILE, 'SITE_IDENTITY_OPERATOR_INVALID', 'operator.json');
  return { mode: 'operator', identity: identityFromOperator(operator) };
}

function build(args) {
  if (args.out === undefined || args.out === '') throw new BuildError('SITE_OUT_MISSING', '--out is required');
  const { mode, identity } = identityOf(args);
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
  // Prepare every file first: a placeholder that is not known stops the build before anything is written.
  const prepared = sources.map((name) => {
    const raw = readFileSync(join(SOURCE_DIR, name));
    if (BINARY_FILE.test(name)) return { name, content: raw };
    const text = substituteTokens(raw.toString('utf8'), identity);
    const left = unresolvedTokens(text);
    if (left.length > 0) {
      throw new BuildError('SITE_TOKEN_UNRESOLVED', `site/${name} has placeholders that are not known: ${left.join(', ')}`);
    }
    return { name, content: Buffer.from(text, 'utf8') };
  });
  for (const { name, content } of prepared) {
    const target = join(out, targetOf(name));
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content);
  }
  return `site built (${mode} identity): ${sources.length} files -> ${args.out} (base /${BASE_DIR}/)`;
}

function main() {
  try {
    console.log(build(parseArgs(process.argv.slice(2))));
  } catch (error) {
    if (!(error instanceof BuildError || error instanceof SiteIdentityError)) throw error;
    console.error(`build-site: ${error.code}: ${error.message}`);
    process.exit(1);
  }
}

main();
