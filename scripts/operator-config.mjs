// Writes the deploy configs of one operator (issue #162) from the git-ignored operator.json and the tracked templates.
// Usage: node scripts/operator-config.mjs <app|admin|site>...
// Reads operator.json, wrangler.toml, wrangler.admin.toml, wrangler.site.toml and config/admin.json from the current
// directory. Every value the requested targets need is validated before any file is written. It overwrites only its own
// outputs (wrangler.deploy.toml, wrangler.admin.deploy.toml, wrangler.site.deploy.toml), never deletes, reads no
// environment variable and never prints an operator value. A missing or invalid value is an explicit error (no fallback
// to any other value).
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { IDENTITY_FIELDS, identityValueProblem } from './site-identity.mjs';

const OPERATOR_FILE = 'operator.json';
const EXAMPLE_FILE = 'scripts/operator.example.json';
const ADMIN_CONFIG_FILE = 'config/admin.json';
const SITE_BASE_PATH = 'shop-prospect-diagnosis';

// The site identity keys (issue #192) are validated by scripts/site-identity.mjs, the same rules the site build uses.
const IDENTITY_KEYS = Object.freeze(IDENTITY_FIELDS.map((entry) => entry.key));

const KNOWN_KEYS = Object.freeze([
  'appWorkerName',
  'adminWorkerName',
  'siteWorkerName',
  'd1DatabaseId',
  'siteRouteHost',
  'siteZoneName',
  ...IDENTITY_KEYS,
]);

const TARGETS = Object.freeze({
  app: Object.freeze({
    template: 'wrangler.toml',
    output: 'wrangler.deploy.toml',
    keys: Object.freeze(['appWorkerName', 'd1DatabaseId', 'siteContactEmail']),
  }),
  admin: Object.freeze({
    template: 'wrangler.admin.toml',
    output: 'wrangler.admin.deploy.toml',
    keys: Object.freeze(['adminWorkerName', 'd1DatabaseId', 'appWorkerName']),
  }),
  site: Object.freeze({
    template: 'wrangler.site.toml',
    output: 'wrangler.site.deploy.toml',
    keys: Object.freeze(['siteWorkerName', 'siteRouteHost', 'siteZoneName', ...IDENTITY_KEYS]),
  }),
});

const WORKER_NAME_RE = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const HOST_RE = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/;

const FORMAT_RULES = Object.freeze({
  appWorkerName: WORKER_NAME_RE,
  adminWorkerName: WORKER_NAME_RE,
  siteWorkerName: WORKER_NAME_RE,
  d1DatabaseId: UUID_RE,
  siteRouteHost: HOST_RE,
  siteZoneName: HOST_RE,
  ...Object.fromEntries(
    IDENTITY_FIELDS.map((entry) => [entry.key, { test: (value) => identityValueProblem(entry, value) === null }]),
  ),
});

class OperatorConfigError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

function parseTargets(argv) {
  if (argv.length === 0) {
    throw new OperatorConfigError(
      'OPERATOR_ARGUMENT_MISSING',
      'name at least one target: app, admin or site (for example: node scripts/operator-config.mjs app admin)',
    );
  }
  const names = [];
  for (const name of argv) {
    if (!Object.hasOwn(TARGETS, name)) {
      throw new OperatorConfigError('OPERATOR_ARGUMENT_UNKNOWN', `unknown target ${name}; use app, admin or site`);
    }
    if (!names.includes(name)) names.push(name);
  }
  return names;
}

function readOperatorFile() {
  let text;
  try {
    text = readFileSync(resolve(process.cwd(), OPERATOR_FILE), 'utf8');
  } catch (error) {
    if (error?.code === 'ENOENT') {
      throw new OperatorConfigError(
        'OPERATOR_FILE_MISSING',
        `create operator.json by copying ${EXAMPLE_FILE} to operator.json, then fill in its values`,
      );
    }
    throw error;
  }
  let parsed;
  try {
    // Older Windows editors and PowerShell 5.1 (-Encoding UTF8) save a UTF-8 byte order mark. JSON.parse rejects it, so
    // it is removed first. This only normalises a valid file; invalid JSON is still an explicit error.
    parsed = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    throw new OperatorConfigError('OPERATOR_FILE_INVALID', 'operator.json is not valid JSON (save it as UTF-8 text)');
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new OperatorConfigError('OPERATOR_FILE_INVALID', 'operator.json must hold one JSON object');
  }
  for (const key of Object.keys(parsed)) {
    if (!KNOWN_KEYS.includes(key)) {
      throw new OperatorConfigError('OPERATOR_KEY_UNKNOWN', `operator.json has an unknown key ${key}`);
    }
  }
  return parsed;
}

function readAppWorkerNameOfAdminConfig() {
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(resolve(process.cwd(), ADMIN_CONFIG_FILE), 'utf8'));
  } catch {
    throw new OperatorConfigError('ADMIN_CONFIG_INVALID', `${ADMIN_CONFIG_FILE} is missing or not valid JSON`);
  }
  const name = parsed?.incidents?.appWorkerName;
  if (typeof name !== 'string' || name === '') {
    throw new OperatorConfigError('ADMIN_CONFIG_INVALID', `${ADMIN_CONFIG_FILE} has no incidents.appWorkerName`);
  }
  return name;
}

function validateOperatorValues(operator, target) {
  for (const key of target.keys) {
    const value = operator[key];
    if (typeof value !== 'string' || value === '') {
      throw new OperatorConfigError('OPERATOR_VALUE_MISSING', `operator.json needs a value for ${key}`);
    }
  }
  for (const key of target.keys) {
    if (!FORMAT_RULES[key].test(operator[key])) {
      throw new OperatorConfigError('OPERATOR_VALUE_INVALID', `the value of ${key} in operator.json has the wrong format`);
    }
  }
  if (target.keys.includes('siteRouteHost')) {
    const host = operator.siteRouteHost;
    const zone = operator.siteZoneName;
    if (host !== zone && !host.endsWith(`.${zone}`)) {
      throw new OperatorConfigError(
        'OPERATOR_VALUE_INVALID',
        'the value of siteRouteHost in operator.json must be siteZoneName or a host under it',
      );
    }
  }
}

function validateDistinctWorkerNames(operator) {
  const names = ['appWorkerName', 'adminWorkerName', 'siteWorkerName']
    .filter((key) => typeof operator[key] === 'string' && operator[key] !== '')
    .map((key) => operator[key]);
  if (new Set(names).size !== names.length) {
    throw new OperatorConfigError('OPERATOR_NAMES_NOT_DISTINCT', 'the Worker names in operator.json must be distinct');
  }
}

function validateAppNameCoupling(operator) {
  // The /incidents page filters the structured logs by this name (src/admin/logs/workers-logs.ts).
  if (operator.appWorkerName !== readAppWorkerNameOfAdminConfig()) {
    throw new OperatorConfigError(
      'OPERATOR_APP_NAME_MISMATCH',
      `appWorkerName in operator.json must equal incidents.appWorkerName in ${ADMIN_CONFIG_FILE}`,
    );
  }
}

function readTemplate(file) {
  try {
    return readFileSync(resolve(process.cwd(), file), 'utf8');
  } catch (error) {
    if (error?.code === 'ENOENT') throw new OperatorConfigError('TEMPLATE_MISSING', `${file} is missing`);
    throw error;
  }
}

function assertTemplateHoldsNoOperatorValue(file, text) {
  const checks = [
    ['name', /^name\s*=/m],
    ['database_id', /database_id/],
    ['routes', /^routes\s*=/m],
    ['zone_name', /zone_name/],
  ];
  for (const [key, pattern] of checks) {
    if (pattern.test(text)) {
      throw new OperatorConfigError(
        'TEMPLATE_HAS_OPERATOR_VALUE',
        `${file}: ${key} must not be set in the tracked template; operator values come from operator.json`,
      );
    }
  }
}

function countLines(lines, pattern) {
  return lines.filter((line) => pattern.test(line)).length;
}

function assertAnchor(file, lines, pattern, what) {
  if (countLines(lines, pattern) !== 1) {
    throw new OperatorConfigError('TEMPLATE_ANCHOR_MISSING', `${file} must contain exactly one ${what}`);
  }
}

// Inserts the operator values into the template text. The result is a valid Wrangler config (see the tests).
function renderConfig(targetName, target, operator) {
  const text = readTemplate(target.template);
  assertTemplateHoldsNoOperatorValue(target.template, text);
  const lines = text.split(/\r?\n/);

  if (targetName === 'site') {
    assertAnchor(target.template, lines, /^\[assets\]\s*$/, '[assets] table');
    const at = lines.findIndex((line) => /^\[assets\]\s*$/.test(line));
    const host = operator.siteRouteHost;
    const zone = operator.siteZoneName;
    lines.splice(
      at,
      0,
      'routes = [',
      `  { pattern = "${host}/${SITE_BASE_PATH}/*", zone_name = "${zone}" },`,
      `  { pattern = "${host}/${SITE_BASE_PATH}", zone_name = "${zone}" },`,
      ']',
      '',
    );
  } else {
    assertAnchor(target.template, lines, /^\[\[d1_databases\]\]\s*$/, '[[d1_databases]] block');
    assertAnchor(target.template, lines, /^database_name\s*=/, 'database_name line');
    const at = lines.findIndex((line) => /^database_name\s*=/.test(line));
    lines.splice(at + 1, 0, `database_id = "${operator.d1DatabaseId}"`);
    if (targetName === 'app') {
      // The contact address of the stop page (issue #198) is a plain variable, not a secret.
      assertAnchor(target.template, lines, /^APP_ENV\s*=/, 'APP_ENV line in [vars]');
      const vars = lines.findIndex((line) => /^APP_ENV\s*=/.test(line));
      lines.splice(vars + 1, 0, `CONTACT_EMAIL = "${operator.siteContactEmail}"`);
    }
  }

  const nameKey = targetName === 'app' ? 'appWorkerName' : targetName === 'admin' ? 'adminWorkerName' : 'siteWorkerName';
  const firstValue = lines.findIndex((line) => line.trim() !== '' && !line.startsWith('#'));
  if (firstValue < 0) throw new OperatorConfigError('TEMPLATE_ANCHOR_MISSING', `${target.template} has no setting`);
  lines.splice(firstValue, 0, `name = "${operator[nameKey]}"`);

  const header = `# Generated by scripts/operator-config.mjs from ${target.template} and operator.json. Do not edit: change operator.json (or ${target.template}) and run the script again.`;
  return `${[header, ...lines].join('\n').replace(/\n*$/, '')}\n`;
}

function buildOutputs(targetNames, operator) {
  return targetNames.map((targetName) => {
    const target = TARGETS[targetName];
    validateOperatorValues(operator, target);
    return { targetName, target };
  });
}

function main(argv) {
  const targetNames = parseTargets(argv);
  const operator = readOperatorFile();
  const targets = buildOutputs(targetNames, operator);
  validateDistinctWorkerNames(operator);
  if (targets.some(({ targetName }) => targetName === 'app' || targetName === 'admin')) {
    validateAppNameCoupling(operator);
  }
  // Every value and template is checked before the first write, so a failure leaves no partial output.
  const rendered = targets.map(({ targetName, target }) => ({
    targetName,
    output: target.output,
    text: renderConfig(targetName, target, operator),
  }));
  for (const { targetName, output, text } of rendered) {
    writeFileSync(resolve(process.cwd(), output), text, 'utf8');
    process.stdout.write(`operator-config: wrote ${output} (${targetName})\n`);
  }
}

try {
  main(process.argv.slice(2));
} catch (error) {
  if (error instanceof OperatorConfigError) {
    process.stderr.write(`operator-config: ${error.code}: ${error.message}\n`);
    process.exitCode = 1;
  } else {
    throw error;
  }
}
