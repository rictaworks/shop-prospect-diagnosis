// SPEC/api/openapi.yaml and the JSON endpoints of both Workers must name the same operations (issue #146).
// Pure file reads: the routes come from the route registrations in src/app and src/admin, and a route is a
// JSON endpoint when its handler answers JSON itself or through one of the JSON helpers.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { listFiles, stripComments } from './scanner';

const ROOT = resolve(__dirname, '../..');
const SOURCE_DIRS = ['src/app', 'src/admin'];
const ROUTE = /\b(?:router|app|routes)\.(get|post|put|patch|delete|all)\(\s*(?:'([^']+)'|([A-Z_]+))/g;
const JSON_ANSWER = /\bc\.json\(|\bResponse\.json\(|\bjsonFailure\(|\bguardRepActionJson\(|\bprepare\(c, true\)/;

/** `METHOD /path/{param}` of every route whose handler answers JSON. */
function jsonOperations(): string[] {
  const found = new Set<string>();
  for (const dir of SOURCE_DIRS) {
    for (const file of listFiles(resolve(ROOT, dir), ['.ts', '.tsx'])) {
      const source = stripComments(readFileSync(file, 'utf8'));
      const routes = [...source.matchAll(ROUTE)];
      routes.forEach((route, index) => {
        const handler = source.slice(route.index, routes[index + 1]?.index);
        if (!JSON_ANSWER.test(handler)) return;
        const [, method = '', path, constant] = route;
        if (path === undefined) throw new Error(`JSON route with a path constant: ${constant}`);
        found.add(`${method.toUpperCase()} ${path.replace(/:(\w+)/g, '{$1}')}`);
      });
    }
  }
  return [...found].sort();
}

/** `METHOD /path/{param}` of every operation under `paths:` of the OpenAPI document. */
function documentedOperations(): string[] {
  const found: string[] = [];
  let inPaths = false;
  let path: string | undefined;
  for (const line of readFileSync(resolve(ROOT, 'SPEC/api/openapi.yaml'), 'utf8').split(/\r?\n/)) {
    if (/^\s*(#|$)/.test(line)) continue;
    if (/^\S/.test(line)) {
      inPaths = line.startsWith('paths:');
      continue;
    }
    if (!inPaths) continue;
    if (/^ {2}\S/.test(line)) {
      path = /^ {2}(\/\S*):$/.exec(line)?.[1];
      if (path === undefined) throw new Error(`unreadable path key: ${line}`);
      continue;
    }
    const method = /^ {4}(get|put|post|delete|options|head|patch|trace):/.exec(line)?.[1];
    if (method !== undefined) found.push(`${method.toUpperCase()} ${path}`);
  }
  return found.sort();
}

describe('SPEC/api/openapi.yaml', () => {
  it('finds the JSON endpoints it is meant to check', () => {
    expect(jsonOperations()).toEqual(
      expect.arrayContaining([
        'POST /workspaces/{id}/leads/{leadId}/draft/generate',
        'POST /workspaces/{id}/leads/{leadId}/reply/classify',
        'POST /workspaces/{id}/weekly-report/summary',
      ]),
    );
  });

  it('documents every JSON endpoint of the code', () => {
    const documented = documentedOperations();
    expect(jsonOperations().filter((operation) => !documented.includes(operation))).toEqual([]);
  });

  it('names no operation that is not a JSON endpoint of the code', () => {
    const implemented = jsonOperations();
    expect(documentedOperations().filter((operation) => !implemented.includes(operation))).toEqual([]);
  });
});
