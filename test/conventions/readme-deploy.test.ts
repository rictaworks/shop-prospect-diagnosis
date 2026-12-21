// README deployment guide checks (issue #117). Pure file reads: no network, no wrangler call.
// The helpers parse the real README, package.json, wrangler*.toml, .env.example and the
// source/script files that read environment variables, so the README cannot drift from them.
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { listFiles } from './scanner';

const ROOT = resolve(__dirname, '../..');
const read = (relative: string): string => readFileSync(resolve(ROOT, relative), 'utf8');
const README = read('README.md');
const PACKAGE = JSON.parse(read('package.json')) as { scripts: Record<string, string> };

// Development-only scripts (issue #169) read API keys for the translation fact-check. Those keys are not deployment
// settings, so the deployment guide does not list them and these scripts are not scanned.
const DEVELOPMENT_ONLY_SCRIPTS = new Set(['i18n-factcheck.mjs', 'i18n-factcheck-fix.mjs']);

// Names the code and configs read from the environment, in the form `env.NAME` / `c.env.NAME` / `process.env.NAME`.
const ENV_READ = /\b(?:c\.)?env\??\.([A-Z][A-Z0-9_]*)\b/g;

export function configNames(root: string): string[] {
  const names = new Set<string>();
  const sources = [
    ...listFiles(join(root, 'src'), ['.ts', '.tsx']),
    ...readdirSync(join(root, 'scripts'))
      .filter((name) => name.endsWith('.mjs') && !DEVELOPMENT_ONLY_SCRIPTS.has(name))
      .map((name) => join(root, 'scripts', name)),
  ];
  for (const file of sources) {
    for (const match of readFileSync(file, 'utf8').matchAll(ENV_READ)) names.add(match[1] ?? '');
  }
  for (const name of readdirSync(root).filter((n) => /^wrangler(\.[\w-]+)?\.toml$/.test(n))) {
    let section = '';
    for (const raw of readFileSync(join(root, name), 'utf8').split('\n')) {
      const line = raw.trim();
      const header = /^\[(.+)\]$/.exec(line);
      if (header) {
        section = header[1] ?? '';
        continue;
      }
      if (section === 'vars') {
        const entry = /^([A-Z][A-Z0-9_]*)\s*=/.exec(line);
        if (entry) names.add(entry[1] ?? '');
      }
      const binding = /^binding\s*=\s*"([A-Z][A-Z0-9_]*)"/.exec(line);
      if (binding) names.add(binding[1] ?? '');
    }
  }
  for (const raw of readFileSync(join(root, '.env.example'), 'utf8').split('\n')) {
    const entry = /^([A-Z][A-Z0-9_]*)=/.exec(raw);
    if (entry) names.add(entry[1] ?? '');
  }
  return [...names].sort();
}

// npm script names a markdown text tells the reader to run.
export function npmScriptsNamed(markdown: string): string[] {
  const named = new Set<string>();
  for (const match of markdown.matchAll(/\bnpm run ([\w:-]+)/g)) named.add(match[1] ?? '');
  for (const match of markdown.matchAll(/\bnpm (test|start)\b/g)) named.add(match[1] ?? '');
  return [...named].sort();
}

export function missingScripts(markdown: string, scripts: Readonly<Record<string, string>>): string[] {
  return npmScriptsNamed(markdown).filter((name) => !(name in scripts));
}

export type Fence = { lang: string; body: string; headingsBefore: number };

// Fenced code blocks, with the number of `#`/`##`/`###` headings that precede each one.
export function fences(markdown: string): Fence[] {
  const out: Fence[] = [];
  let headings = 0;
  let open: { lang: string; lines: string[]; headingsBefore: number } | undefined;
  for (const line of markdown.split('\n')) {
    if (open === undefined) {
      const start = /^```(\S*)\s*$/.exec(line);
      if (start) {
        open = { lang: start[1] ?? '', lines: [], headingsBefore: headings };
      } else if (/^#{1,6} /.test(line)) {
        headings += 1;
      }
    } else if (/^```\s*$/.test(line)) {
      out.push({ lang: open.lang, body: open.lines.join('\n'), headingsBefore: open.headingsBefore });
      open = undefined;
    } else {
      open.lines.push(line);
    }
  }
  return out;
}

// The trimmed, non-empty lines of a fenced block.
export function fenceLines(fence: Fence): string[] {
  return fence.body
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '');
}

// The Updating fence that runs the update commands (the one that checks out the new tag).
export function updateFence(updating: string): Fence | undefined {
  return fences(updating).find((fence) => fenceLines(fence).includes('git checkout <tag>'));
}

export function urlHosts(markdown: string): string[] {
  const hosts = new Set<string>();
  for (const match of markdown.matchAll(/https?:\/\/[^\s`)"']+/g)) {
    const host = /^https?:\/\/([^/:\s]+)/.exec(match[0])?.[1];
    if (host !== undefined) hosts.add(host);
  }
  return [...hosts].sort();
}

// The text from a `## <title>` heading up to the next `## ` heading (subsections `### ` stay inside).
export function section(markdown: string, title: string): string {
  const start = markdown.search(new RegExp(`^## ${title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'm'));
  if (start < 0) return '';
  const rest = markdown.slice(start + 1);
  const next = rest.search(/^## /m);
  return next < 0 ? markdown.slice(start) : markdown.slice(start, start + 1 + next);
}

const PRODUCTION = section(README, 'Production deployment');
const LOCAL = section(README, 'Local development');

describe('README deployment guide (issue #117)', () => {
  it('T1 collects every name the code and wrangler configs read', () => {
    expect(configNames(ROOT)).toEqual(
      [
        'APP_BASE_URL',
        'APP_ENV',
        'CF_ACCESS_AUD',
        'CF_ACCESS_TEAM_DOMAIN',
        'CF_ACCOUNT_ID',
        'CF_OBSERVABILITY_API_TOKEN',
        'CONTACT_EMAIL',
        'DB',
        'DEV_AUTH_AS',
        'GOOGLE_CLIENT_ID',
        'GOOGLE_CLIENT_SECRET',
        'SESSION_SECRET',
        'SITE_BASE_URL',
        'TURNSTILE_SECRET_KEY',
        'TURNSTILE_SITE_KEY',
        'WEB_ANALYTICS_TOKEN',
      ].sort(),
    );
  });

  const names = configNames(ROOT);
  it.each(names)('T2 README names %s in the production section', (name) => {
    expect(PRODUCTION).toContain(`\`${name}\``);
  });

  it('T3 README names only npm scripts that exist', () => {
    expect(missingScripts(README, PACKAGE.scripts)).toEqual([]);
  });

  it('T3b npmScriptsNamed reports a script that does not exist', () => {
    expect(missingScripts('run `npm run deploy:nothing` and then npm test', PACKAGE.scripts)).toEqual([
      'deploy:nothing',
    ]);
  });

  // T4 (fails today: the production section still deploys the tracked configs with a bare wrangler deploy)
  it('T4 README names the deploy and migration commands that exist', () => {
    for (const command of [
      'npx wrangler d1 create shop-prospect-diagnosis',
      'npx wrangler d1 migrations apply shop-prospect-diagnosis --remote -c wrangler.deploy.toml',
      'npm run deploy:config',
      'npm run deploy:app',
      'npm run deploy:admin',
      'npm run deploy:site',
      'npx wrangler secret put',
      '-c wrangler.admin.deploy.toml',
    ]) {
      expect(PRODUCTION, command).toContain(command);
    }
    // A bare deploy would use the tracked template, which has no Worker name (issue #162).
    expect(PRODUCTION).not.toMatch(/npx wrangler deploy\b/);
    for (const command of [
      '--local',
      'npm run dev:seed',
      'Copy-Item .env.example .dev.vars',
      '-c wrangler.admin.toml --port 8788',
      'npm run dev:site',
      'SQLITE_BUSY',
    ]) {
      expect(LOCAL, command).toContain(command);
    }
  });

  it('T5 README requires a Node.js version that wrangler accepts', () => {
    const wranglerEngines = (JSON.parse(read('node_modules/wrangler/package.json')) as { engines: { node: string } })
      .engines.node;
    expect(wranglerEngines).toBe('>=22.19.0');
    expect(README).toContain('Node.js 22.19');
  });

  it('T6 README commands are PowerShell; bash appears only right after a differing PowerShell block', () => {
    const all = fences(README);
    expect(all.some((f) => f.lang === 'powershell')).toBe(true);
    all.forEach((fence, index) => {
      expect(['powershell', 'bash', 'text']).toContain(fence.lang);
      if (fence.lang !== 'bash') return;
      const previous = all[index - 1];
      expect(previous?.lang, `bash fence ${index} needs a powershell fence before it`).toBe('powershell');
      expect(previous?.headingsBefore).toBe(fence.headingsBefore);
      expect(previous?.body.trim()).not.toBe(fence.body.trim());
    });
  });

  it('T7 README holds no real ids, internal hostnames or secret-shaped values', () => {
    expect(README).not.toMatch(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/i);
    expect(README).not.toMatch(/[a-z0-9-]+\.rictaworks\.jp/i);
    expect(README).not.toMatch(/\b[0-9a-f]{32}\b/i);
    const allowed = (host: string): boolean =>
      host === 'localhost' ||
      host === 'example.com' ||
      host.endsWith('.example.com') ||
      host.includes('<') ||
      [
        'dash.cloudflare.com',
        'one.dash.cloudflare.com',
        'console.cloud.google.com',
        'developers.cloudflare.com',
        'nodejs.org',
        'git-scm.com',
        'github.com',
      ].includes(host);
    expect(urlHosts(README).filter((host) => !allowed(host))).toEqual([]);
  });

  it('T8 README does not claim automatic deployment', () => {
    expect(PRODUCTION).not.toMatch(/release[s]? .*trigger|automatic(ally)? deploy/i);
  });

  it('T9 README says E2E needs WSL on Windows and does not claim Git Bash', () => {
    expect(LOCAL).toContain('WSL');
    expect(README).not.toContain('Git Bash');
  });

  it('T10 README marks the optional secrets and shows both shells for the headless variables', () => {
    expect(PRODUCTION).toMatch(/optional[^\n]*skip|skip[^\n]*optional/i);
    expect(PRODUCTION).toContain('$env:CLOUDFLARE_API_TOKEN');
    expect(PRODUCTION).toContain('$env:CLOUDFLARE_ACCOUNT_ID');
    expect(PRODUCTION).toContain('export CLOUDFLARE_API_TOKEN');
    expect(PRODUCTION).toContain('export CLOUDFLARE_ACCOUNT_ID');
  });
});

// The text of one numbered step of the production section, from its `N. ` line to the next numbered step.
function stepText(number: number): string {
  const lines = PRODUCTION.split('\n');
  const start = lines.findIndex((line) => line.startsWith(`${number}. `));
  if (start < 0) return '';
  const next = lines.findIndex((line, index) => index > start && /^\d+\. /.test(line));
  return lines.slice(start, next < 0 ? undefined : next).join('\n');
}

describe('README static site steps for self-hosted deployments (issue #134)', () => {
  const UPDATING = PRODUCTION.slice(PRODUCTION.indexOf('### Updating'));

  // Fails today: step 5 still tells the reader to edit wrangler.site.toml (issue #162 moved the route to operator.json).
  it('step 5 points the static site route at operator.json, not at a tracked file', () => {
    const bullet = PRODUCTION.split('\n').find((line) => line.startsWith('   - Static site:')) ?? '';
    expect(bullet).toContain('`siteRouteHost`');
    expect(bullet).toContain('`siteZoneName`');
    expect(bullet).toContain('operator.json');
    expect(bullet).not.toContain('wrangler.site.toml');
    expect(PRODUCTION).not.toContain('Only the maintainer deploys it');
  });

  it('Updating keeps deploy:site out of the commands everyone runs', () => {
    const everyone = updateFence(UPDATING);
    expect(everyone).toBeDefined();
    expect(everyone?.body).not.toContain('deploy:site');
    const note = UPDATING.indexOf('Only run npm run deploy:site if you are deploying the static pages yourself.');
    expect(note).toBeGreaterThan(-1);
    expect(UPDATING.indexOf('\nnpm run deploy:site')).toBeGreaterThan(note);
  });
});

describe('README operator values (issue #162)', () => {
  const UPDATING = PRODUCTION.slice(PRODUCTION.indexOf('### Updating'));

  // R1 (fails today: step 2 tells the reader to edit wrangler.toml)
  it('step 2 copies the example into operator.json and fills in the D1 id, with the generator command', () => {
    const step = stepText(2);
    expect(step).toContain('Copy-Item scripts/operator.example.json operator.json');
    expect(step).toContain('cp scripts/operator.example.json operator.json');
    expect(step).toContain('`d1DatabaseId`');
    expect(step).toContain('npm run deploy:config');
    expect(step).toContain('UTF-8');
    expect(step).not.toContain('replacing the committed value');
  });

  // R2 (fails today: step 10 tells the reader to edit wrangler.site.toml)
  it('step 10 starts by naming the site keys in operator.json and does not ask for a tracked file edit', () => {
    const step = stepText(10);
    expect(step.split('\n')[0]).toMatch(/^10\. [^\n]*`siteRouteHost`[^\n]*`siteZoneName`[^\n]*`operator\.json`/);
    expect(step).toContain('`siteWorkerName`');
    expect(step).not.toMatch(/(change|edit|update|replace)[^.\n]*wrangler\.site\.toml/i);
  });

  // R3 (fails today: the production section names wrangler.toml and wrangler.admin.toml as files to edit)
  it('never tells the reader to edit a tracked Wrangler config', () => {
    expect(PRODUCTION).not.toMatch(/(change|edit|update|replace)[^.\n]*wrangler(\.[a-z]+)?\.toml/i);
  });

  // R4 (fails today: scripts/operator.example.json does not exist yet)
  it('the example operator file lists every key with an empty value, and the production section names each key', () => {
    const example = JSON.parse(read('scripts/operator.example.json')) as Record<string, string>;
    expect(Object.keys(example).sort()).toEqual(
      [
        'adminWorkerName',
        'appWorkerName',
        'd1DatabaseId',
        'siteRouteHost',
        'siteWorkerName',
        'siteZoneName',
        'siteOperatorName',
        'siteContactEmail',
        'siteOperatorUrl',
        'siteSourceUrl',
      ].sort(),
    );
    for (const [key, value] of Object.entries(example)) {
      expect(value, key).toBe('');
      expect(PRODUCTION, key).toContain(`\`${key}\``);
    }
  });

  // R5 (fails today: Updating still deploys with bare wrangler deploy and has no note on operator.json)
  it('Updating deploys through the npm scripts and says operator.json is git-ignored', () => {
    const everyone = updateFence(UPDATING);
    expect(everyone, 'Updating needs a fence that runs git checkout <tag>').toBeDefined();
    expect(everyone?.body).toContain('npm run deploy:app');
    expect(everyone?.body).toContain('npm run deploy:admin');
    expect(everyone?.body).not.toContain('deploy:site');
    expect(everyone?.body).not.toMatch(/npx wrangler deploy\b/);
    expect(UPDATING).toMatch(/operator\.json[^\n]*git-ignored|git-ignored[^\n]*operator\.json/);
  });

  // R5b: a Release Source code (zip) has no .git folder, so git fetch and git checkout cannot run there.
  it('Updating tells a Source code (zip) user that git fetch and git checkout do not work, extract into a new folder, copy operator.json and start at npm ci', () => {
    const sentence = UPDATING.split(/(?<=\.)\s+/).find((text) => /source code \(zip\)/i.test(text));
    expect(sentence).toBeDefined();
    expect(sentence).toMatch(/`git fetch` and `git checkout` do not work/);
    expect(sentence).toMatch(/new folder/i);
    expect(sentence).toContain('`operator.json`');
    expect(sentence).toMatch(/from `npm ci`/);
    const everyone = updateFence(UPDATING);
    expect(everyone, 'Updating needs a fence that runs git checkout <tag>').toBeDefined();
    expect(everyone?.body.split('\n')).toContain('git checkout <tag>');
    expect(everyone?.body.split('\n')).toContain('npm ci');
  });
});

describe('README clone and update by release tag (issue #163)', () => {
  const GET = section(README, 'Get the code');
  const UPDATE_SECTION = PRODUCTION.slice(PRODUCTION.indexOf('### Updating'));
  const CLONE_LINE = 'git clone --branch <tag> https://github.com/rictaworks/shop-prospect-diagnosis.git';
  const LS_REMOTE_LINE = 'git ls-remote --tags https://github.com/rictaworks/shop-prospect-diagnosis.git';

  // C1 (fails today: there is no `## Get the code` section)
  it('C1 Get the code comes after Requirements and before Local development and Production deployment', () => {
    const at = (heading: string): number => README.indexOf(heading);
    expect(at('## Get the code')).toBeGreaterThan(-1);
    expect(at('## Requirements')).toBeLessThan(at('## Get the code'));
    expect(at('## Get the code')).toBeLessThan(at('## Local development'));
    expect(at('## Local development')).toBeLessThan(at('## Production deployment'));
  });

  // C2 (fails today: Get the code is empty, so no clone fence exists)
  it('C2 a PowerShell fence clones the tag, cds into the folder and runs npm ci, in that order', () => {
    const fence = fences(GET).find((f) => f.lang === 'powershell' && fenceLines(f).includes(CLONE_LINE));
    expect(fence).toBeDefined();
    const lines = fenceLines(fence as Fence);
    expect(lines.slice(0, 3)).toEqual([CLONE_LINE, 'cd shop-prospect-diagnosis', 'npm ci']);
  });

  // C3 (fails today: no clone fence)
  it('C3 the folder the cd enters is the repository name in the clone URL', () => {
    const fence = fences(GET).find((f) => fenceLines(f).includes(CLONE_LINE));
    expect(fence).toBeDefined();
    const lines = fenceLines(fence as Fence);
    const repo = /\/([^/]+)\.git$/.exec(CLONE_LINE)?.[1];
    const cdLine = lines.find((line) => line.startsWith('cd '));
    expect(repo).toBe('shop-prospect-diagnosis');
    expect(cdLine).toBe(`cd ${repo}`);
  });

  // C4 (fails today: Get the code is empty)
  it('C4 shows how to list the release tags and how to fill in the <tag> placeholder', () => {
    expect(fences(GET).some((f) => f.lang === 'powershell' && f.body.includes(LS_REMOTE_LINE))).toBe(true);
    expect(GET).toMatch(/including the angle brackets/);
    expect(GET).toContain('`vMM.mm.dd`');
    expect(GET).toContain('docs/RELEASING.md');
  });

  // C5 (fails today: the production intro does not mention npm ci or Get the code)
  it('C5 the production section says npm ci must run first', () => {
    const intro = PRODUCTION.slice(0, PRODUCTION.search(/^1\. /m));
    expect(intro).toContain('`npm ci`');
    expect(intro).toContain('Get the code');
  });

  // C6 (fails today: README.md:23 runs cd shop-prospect-diagnosis after the folder is already entered)
  it('C6 Local development does not change directory itself and points to Get the code', () => {
    for (const fence of fences(LOCAL)) {
      expect(fenceLines(fence).some((line) => line.startsWith('cd '))).toBe(false);
    }
    expect(LOCAL).toContain('Get the code');
  });

  // C7 (fails today: Updating has no fetch and tag list fence)
  it('C7 Updating checks for a newer tag with git fetch --tags and git tag --list before the checkout', () => {
    const fetchFence = fences(UPDATE_SECTION).find(
      (f) => f.lang === 'powershell' && fenceLines(f).includes('git fetch --tags'),
    );
    expect(fetchFence).toBeDefined();
    const lines = fenceLines(fetchFence as Fence);
    expect(lines).toContain('git tag --list');
    expect(lines).toContain('git describe --tags');
    // fences() returns new objects on each call, so the order is compared by body text.
    const bodies = fences(UPDATE_SECTION).map((f) => f.body);
    expect(bodies.indexOf((fetchFence as Fence).body)).toBeLessThan(
      bodies.indexOf((updateFence(UPDATE_SECTION) as Fence).body),
    );
  });

  // C8 (fails today: no git checkout <tag> fence)
  it('C8 Updating runs checkout, npm ci, test, build and the deploys in that order', () => {
    const fence = updateFence(UPDATE_SECTION);
    expect(fence).toBeDefined();
    expect(fenceLines(fence as Fence)).toEqual([
      'git checkout <tag>',
      'npm ci',
      'npm test',
      'npm run build',
      'npm run deploy:config',
      'npx wrangler d1 migrations apply shop-prospect-diagnosis --remote -c wrangler.deploy.toml',
      'npm run deploy:app',
      'npm run deploy:admin',
    ]);
  });

  // C9 (fails today: README.md:282 and :292 use git pull, which fails on a tag clone's detached HEAD)
  it('C9 the README never tells the reader to git pull', () => {
    expect(README).not.toMatch(/\bgit pull\b/);
  });

  // C10 (fails today: the README has no git checkout or clone --branch with the placeholder yet)
  it('C10 every git checkout or clone --branch in the README uses the <tag> placeholder', () => {
    const uses = [...README.matchAll(/git (?:checkout|clone --branch) ([^\s`]+)/g)].map((m) => m[1]);
    expect(uses.length).toBeGreaterThanOrEqual(2);
    for (const argument of uses) expect(argument).toBe('<tag>');
  });

  // C11 (fails today: the sentence says git pull keeps operator.json)
  it('C11 Updating says in one sentence that operator.json survives git checkout', () => {
    const sentence = UPDATE_SECTION.split(/(?<=\.)\s+/).find(
      (text) => text.includes('operator.json') && text.includes('git-ignored') && text.includes('git checkout'),
    );
    expect(sentence).toBeDefined();
  });

  // C12 (fails today: no shallow clone paragraph)
  it('C12 Get the code documents --depth 1 together with git fetch --tags', () => {
    expect(GET).toContain('--depth 1');
    const paragraph = GET.split(/\n\s*\n/).find((text) => text.includes('--depth 1')) ?? '';
    expect(paragraph).toContain('git fetch --tags');
    expect(PRODUCTION).not.toContain('--depth 1');
  });

  // C13 (fails today: no explanation of a blocked checkout)
  it('C13 Updating explains a blocked checkout and how to set the local edits aside', () => {
    expect(UPDATE_SECTION).toContain('Your local changes');
    expect(UPDATE_SECTION).toContain('`git stash`');
  });

  // C14 (fails until the zip paragraph in Get the code points to Updating instead of saying Updating does not apply)
  it('C14 the zip paragraph in Get the code points to Updating, which really covers a zip copy', () => {
    const paragraph = GET.split(/\n\s*\n/).find((text) => /source code \(zip\)/i.test(text)) ?? '';
    expect(paragraph).not.toBe('');
    expect(paragraph).toMatch(/`git fetch` and `git checkout` do not work/);
    expect(paragraph).toContain('Updating');
    expect(paragraph).not.toMatch(/do(?:es)? not apply/i);
    expect(paragraph).toMatch(/clone/i);
    // The pointer must lead somewhere: Updating has a paragraph for a Source code (zip) copy.
    expect(UPDATE_SECTION.split(/\n\s*\n/).some((text) => /source code \(zip\)/i.test(text))).toBe(true);
  });

  // C15 (guard: the Updating placeholder sentence tells the reader to replace the angle brackets too)
  it('C15 Updating says to replace <tag> including the angle brackets', () => {
    const sentence = UPDATE_SECTION.split(/(?<=\.)\s+/).find((text) => text.includes('`<tag>`'));
    expect(sentence).toBeDefined();
    expect(sentence).toMatch(/including the angle brackets/);
  });
});
