import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { LEAD_STATES } from '../../src/core/types';
import { listFiles } from './scanner';

const ROOT = resolve(__dirname, '../..');
const read = (relative: string): string => readFileSync(resolve(ROOT, relative), 'utf8');
const rel = (file: string): string => file.slice(ROOT.length + 1).replace(/\\/g, '/');

// Path constants used in route registrations instead of a string literal.
const PATH_CONSTANTS: Readonly<Record<string, string>> = { OPT_OUT_PATH: '/opt-out' };

function routesIn(dir: string): string[] {
  const found = new Set<string>();
  for (const file of listFiles(resolve(ROOT, dir), ['.ts', '.tsx'])) {
    const text = readFileSync(file, 'utf8');
    for (const match of text.matchAll(/\b(?:router|app|routes)\.(?:get|post)\(\s*(?:'([^']+)'|([A-Z_]+))/g)) {
      const path = match[1] ?? PATH_CONSTANTS[match[2] ?? ''];
      if (path === undefined) throw new Error(`unknown route path constant in ${rel(file)}: ${match[2]}`);
      found.add(path);
    }
  }
  return [...found].sort();
}

// The README may write a route in full or, inside a row of its page, as ".../tail" after the lead or workspace prefix.
function tailOf(path: string): string {
  for (const prefix of ['/workspaces/:id/leads/:leadId', '/workspaces/:id']) {
    if (path.startsWith(`${prefix}/`)) return path.slice(prefix.length);
  }
  return path;
}

describe('README lists every page route', () => {
  const readme = read('README.md');

  it('finds the routes it is meant to check', () => {
    expect(routesIn('src/app').length).toBeGreaterThan(30);
    expect(routesIn('src/admin')).toEqual(['/incidents', '/stops']);
  });

  it.each(routesIn('src/app'))('App Worker route %s is in the README', (path) => {
    expect(readme.includes(path) || readme.includes(tailOf(path))).toBe(true);
  });

  it.each(routesIn('src/admin'))('admin Worker route %s is in the Admin Worker pages table', (path) => {
    const section = readme.slice(readme.indexOf('## Admin Worker pages'), readme.indexOf('## API'));
    expect(section).toContain(`\`${path}\``);
    expect(section).toContain('Cloudflare Access');
  });

  it('says that the reply classify button sends the Jev key in X-Jev-Key', () => {
    const row = readme.split('\n').find((line) => line.includes('/assets/byok-client.js')) ?? '';
    expect(row).toContain('X-Jev-Key');
    expect(row).toContain('X-Gemini-Key');
    expect(row).toContain('reply/classify');
  });
});

describe('byok-client.ts header comment', () => {
  it('names the Jev key request, not only the Gemini ones', () => {
    const header = read('src/app/static/byok-client.ts').split('\n').slice(0, 6).join('\n');
    expect(header).toContain('X-Jev-Key');
    expect(header).toContain('reply/classify');
    expect(header).toContain('X-Gemini-Key');
  });
});

describe('SPEC', () => {
  const specFiles = readdirSync(resolve(ROOT, 'SPEC')).filter((name) => name.endsWith('.md') && name !== 'README.md');
  const index = read('SPEC/README.md');

  it('has the diagram files the issue asks for', () => {
    for (const name of ['er.md', 'dfd.md', 'sequence.md', 'class.md', 'state.md', 'usecase.md']) {
      expect(specFiles).toContain(name);
    }
  });

  it('README lists exactly the files that exist', () => {
    const linked = [...index.matchAll(/\]\(([^)]+)\)/g)].map((match) => match[1] ?? '');
    const local = linked.filter((target) => !target.startsWith('..'));
    for (const target of local) expect(existsSync(resolve(ROOT, 'SPEC', target)), target).toBe(true);
    expect(local.filter((target) => target.endsWith('.md')).sort()).toEqual([...specFiles].sort());
    expect(local).toContain('api/');
  });

  it.each(specFiles)('%s has a Mermaid diagram and a Sources section naming existing files', (name) => {
    const text = read(`SPEC/${name}`);
    expect(text).toContain('```mermaid');
    const sources = text.slice(text.lastIndexOf('## Sources'));
    expect(sources.startsWith('## Sources')).toBe(true);
    const cited = [...sources.matchAll(/`((?:src|migrations|config)\/[^`]+|wrangler[^`]*\.toml)`/g)].map((m) => m[1] ?? '');
    expect(cited.length).toBeGreaterThan(0);
    for (const path of cited) expect(existsSync(resolve(ROOT, path)), `${name}: ${path}`).toBe(true);
  });
});

describe('SPEC/er.md', () => {
  const er = read('SPEC/er.md');
  const migrations = readdirSync(resolve(ROOT, 'migrations')).filter((name) => name.endsWith('.sql')).sort();

  it('cites every migration as a source', () => {
    expect(migrations.length).toBeGreaterThanOrEqual(11);
    for (const name of migrations) expect(er, name).toContain(`migrations/${name}`);
  });

  it('has an entity for every table the migrations leave behind', () => {
    const created = migrations.flatMap((name) =>
      [...read(`migrations/${name}`).matchAll(/^CREATE TABLE (\w+)/gm)].map((match) => match[1] ?? ''),
    );
    // A rebuilt table is created as <name>_new and renamed (0005, 0008); the name that stays is the one without _new.
    const tables = created.filter((name) => !name.endsWith('_new'));
    for (const table of tables) expect(er, table).toMatch(new RegExp(`^    ${table} \\{`, 'm'));
  });

  it('has every column added by an ALTER TABLE', () => {
    for (const name of migrations) {
      for (const match of read(`migrations/${name}`).matchAll(/^ALTER TABLE (\w+) ADD COLUMN (\w+)/gm)) {
        const [, table, column] = match;
        const block = er.match(new RegExp(`^    ${table} \\{[\\s\\S]*?^    \\}`, 'm'))?.[0] ?? '';
        expect(block, `${table}.${column}`).toMatch(new RegExp(`\\s${column}[\\s"]`));
      }
    }
  });
});

describe('SPEC/state.md', () => {
  it('draws every lead state', () => {
    const diagram = read('SPEC/state.md').split('```mermaid')[1] ?? '';
    for (const state of LEAD_STATES) expect(diagram, state).toMatch(new RegExp(`\\b${state}\\b`));
  });
});

describe('README lists every static site page', () => {
  const readme = read('README.md');
  const start = readme.indexOf('## Static site pages');
  const end = readme.indexOf('\n## ', start + 1);
  const section = start < 0 ? '' : readme.slice(start, end < 0 ? undefined : end);
  const siteRoot = resolve(ROOT, 'site');

  function urlOf(file: string): string {
    const path = file.slice(siteRoot.length).replace(/\\/g, '/');
    if (path === '/index.html') return '/';
    if (path.endsWith('/index.html')) return path.slice(0, -'index.html'.length);
    return path.slice(0, -'.html'.length);
  }

  it('has the section', () => {
    expect(readme).toContain('## Static site pages');
  });

  it('no longer says the manual is added by a later issue', () => {
    expect(section).not.toContain('added by a later issue');
  });

  it('documents the route and the deploy command', () => {
    expect(section).toContain('wrangler.site.toml');
    expect(section).toContain('npm run deploy:site');
  });

  it.each(listFiles(siteRoot, ['.html']).map((file) => [rel(file), file]))('%s is listed', (_name, file) => {
    const f = file as string;
    if (rel(f).endsWith('/404.html')) {
      expect(section).toContain('any unknown path');
    } else {
      expect(section).toContain(`\`${urlOf(f)}\``);
    }
  });
});

describe('configuration comments and requirements match the product (issue #134)', () => {
  it('wrangler.toml describes SITE_BASE_URL as the product page URL with an optional path', () => {
    const comment = read('wrangler.toml').split('\n').find((line) => line.startsWith('# SITE_BASE_URL')) ?? '';
    expect(comment).toContain('the product page URL');
    expect(comment).toContain('optional path');
    expect(comment).not.toContain('no path');
  });

  it('requirements 11.1 lists no terms, privacy policy or operator page on the static site', () => {
    const row = read('requirements.md').split('\n').find((line) => line.startsWith('| 静的サイト |')) ?? '';
    expect(row).toContain('LP・マニュアルを配信する');
    expect(row).not.toMatch(/利用規約|プライバシーポリシー|運営者情報/);
  });
});

// Issue #162: readers who get the code as a Release zip have no ENV folder (git-ignored), so no tracked file may point
// them there. CLAUDE.md is the development rule for maintainers and is the only exception. The scan walks the file
// system, not git, because a zip copy has no .git directory.
describe('no tracked file points readers to the git-ignored ENV folder (issue #162)', () => {
  const SKIPPED = new Set([
    'node_modules',
    '.git',
    '.wrangler',
    'dist',
    'DELETE',
    'ENV',
    'TASKS',
    'WORK',
    'DEBUG',
    'CLIENT',
    '.claude',
    'test-results',
    'playwright-report',
  ]);
  const NEEDLE = ['ENV', 'PRODUCTION.md'].join('/');

  function filesUnder(dir: string): string[] {
    const out: string[] = [];
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        if (!SKIPPED.has(entry.name)) out.push(...filesUnder(join(dir, entry.name)));
      } else if (entry.isFile() && !(dir === ROOT && entry.name === 'CLAUDE.md')) {
        out.push(join(dir, entry.name));
      }
    }
    return out;
  }

  it('finds the files it scans', () => {
    expect(filesUnder(ROOT).length).toBeGreaterThan(50);
  });

  it('has no reference outside CLAUDE.md', () => {
    const offenders = filesUnder(ROOT)
      .filter((file) => readFileSync(file, 'utf8').includes(NEEDLE))
      .map((file) => rel(file));
    expect(offenders).toEqual([]);
  });
});

describe('release tags in README match docs/RELEASING.md (issue #163)', () => {
  const README_TEXT = read('README.md');
  const RELEASING = read('docs/RELEASING.md');
  const GET_CODE = README_TEXT.slice(README_TEXT.indexOf('## Get the code'));
  const GET_CODE_SECTION = GET_CODE.slice(
    0,
    GET_CODE.indexOf('\n## ', 1) < 0 ? undefined : GET_CODE.indexOf('\n## ', 1),
  );

  // D1 (passes today: guards that RELEASING.md keeps the annotated MM.mm.dd tag rule the README relies on)
  it('D1 RELEASING.md defines annotated MM.mm.dd tags with a v-prefixed example', () => {
    expect(RELEASING).toContain('`MM.mm.dd`');
    expect(RELEASING).toContain('git tag -a v01.01.00');
  });

  // D2 (fails today: there is no Get the code section)
  it('D2 README Get the code names the vMM.mm.dd tag form and links RELEASING.md', () => {
    expect(README_TEXT).toContain('## Get the code');
    expect(GET_CODE_SECTION).toContain('`vMM.mm.dd`');
    expect(GET_CODE_SECTION).toContain('](docs/RELEASING.md)');
  });

  // D3 (fails today: README.md:282 and :292 still say git pull)
  it('D3 neither README nor RELEASING.md tells the reader to update with git pull', () => {
    expect(README_TEXT).not.toMatch(/\bgit pull\b/);
    expect(RELEASING).not.toMatch(/\bgit pull\b/);
  });
});
