// Repository convention scanners (CLAUDE.md: no hardcoded strings, no native dialogs,
// no emoji, no module-level mutable state). Kept outside src/ as a dev tool.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

export type Finding = { file: string; line: number; rule: string; text: string };

const SOURCE_EXTENSIONS = ['.ts', '.tsx'];
const IGNORED_DIRS = new Set(['node_modules', '.git', '.wrangler', 'i18n']);

export function listFiles(root: string, extensions: readonly string[]): string[] {
  const out: string[] = [];
  let entries: string[];
  try {
    entries = readdirSync(root);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return out;
    throw error;
  }
  for (const name of entries) {
    if (IGNORED_DIRS.has(name)) continue;
    const path = join(root, name);
    if (statSync(path).isDirectory()) {
      out.push(...listFiles(path, extensions));
    } else if (extensions.some((ext) => name.endsWith(ext))) {
      out.push(path);
    }
  }
  return out;
}

export function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' ')).replace(/(^|[^:'"`])\/\/.*$/gm, '$1');
}

const STRING_LITERAL = /'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"|`(?:[^`\\]|\\.)*`/g;
const MODULE_SPECIFIER_LINE = /^\s*(import|export)\b.*\bfrom\s+['"]|^\s*import\s+['"]/;

const SQL_STATEMENT = /^(SELECT|INSERT|UPDATE|DELETE|WITH|CREATE|REPLACE)\s/;

// A literal is "user-facing text" when it contains non-ASCII characters or
// two words separated by a space. Identifiers, keys, paths and codes pass.
export function isHumanText(literal: string): boolean {
  const body = literal.slice(1, -1).replace(/\$\{[^}]*\}/g, '');
  // Only the doctype declaration is exempt; other markup (e.g. comments) is still text.
  if (/^<!doctype html>$/i.test(body)) return false;
  // SQL statements are not user-facing copy: an uppercase SQL keyword followed by whitespace.
  if (SQL_STATEMENT.test(body.trim())) return false;
  // eslint-disable-next-line no-control-regex
  if (/[^\x00-\x7F]/.test(body)) return true;
  return /[A-Za-z]{2,}\s+[A-Za-z]{2,}/.test(body);
}

export function findHardcodedStrings(file: string, source: string): Finding[] {
  const findings: Finding[] = [];
  stripComments(source)
    .split('\n')
    .forEach((line, index) => {
      if (MODULE_SPECIFIER_LINE.test(line)) return;
      for (const match of line.matchAll(STRING_LITERAL)) {
        if (isHumanText(match[0])) {
          findings.push({ file, line: index + 1, rule: 'hardcoded-string', text: match[0] });
        }
      }
      const jsxText = line.match(/>([^<>{}]*[A-Za-z]{2,}\s+[A-Za-z]{2,}[^<>{}]*)</);
      if (jsxText?.[1] !== undefined && !/[=;]/.test(jsxText[1])) {
        findings.push({ file, line: index + 1, rule: 'hardcoded-jsx-text', text: jsxText[1].trim() });
      }
    });
  return findings;
}

export function findNativeDialogs(file: string, source: string): Finding[] {
  const findings: Finding[] = [];
  stripComments(source)
    .split('\n')
    .forEach((line, index) => {
      const match = line.match(/(?<![\w.$])(?:(?:window|globalThis|self)\.)?(alert|confirm|prompt)\s*\(/);
      if (match) findings.push({ file, line: index + 1, rule: 'native-dialog', text: match[0] });
    });
  return findings;
}

export function findInlineStyleAttributes(file: string, source: string): Finding[] {
  const findings: Finding[] = [];
  stripComments(source)
    .split('\n')
    .forEach((line, index) => {
      const match = line.match(/<[A-Za-z][\w.-]*\s[^>]*?\bstyle\s*=/);
      if (match) findings.push({ file, line: index + 1, rule: 'inline-style', text: match[0] });
    });
  return findings;
}

const EMOJI = /[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}]/u;

export function findEmoji(file: string, source: string): Finding[] {
  const findings: Finding[] = [];
  source.split('\n').forEach((line, index) => {
    const match = line.match(EMOJI);
    if (match) findings.push({ file, line: index + 1, rule: 'emoji', text: match[0] });
  });
  return findings;
}

export function findModuleMutableState(file: string, source: string): Finding[] {
  const findings: Finding[] = [];
  stripComments(source)
    .split('\n')
    .forEach((line, index) => {
      if (/^(export\s+)?(let|var)\s/.test(line)) {
        findings.push({ file, line: index + 1, rule: 'module-mutable-state', text: line.trim() });
      }
    });
  return findings;
}

export function scan(
  root: string,
  dirs: readonly string[],
  extensions: readonly string[],
  check: (file: string, source: string) => Finding[],
): Finding[] {
  return dirs
    .flatMap((dir) => listFiles(join(root, dir), extensions))
    .flatMap((path) => check(relative(root, path), readFileSync(path, 'utf8')));
}

export { SOURCE_EXTENSIONS };
