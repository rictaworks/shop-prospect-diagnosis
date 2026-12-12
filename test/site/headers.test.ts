import { describe, expect, it } from 'vitest';
import { read, siteHtmlFiles } from './files';
import { readFileSync } from 'node:fs';

type Block = { path: string; headers: Map<string, string> };

function parseHeaders(text: string): Block[] {
  const blocks: Block[] = [];
  for (const line of text.split('\n')) {
    if (line.trim() === '') continue;
    if (!/^\s/.test(line)) {
      blocks.push({ path: line.trim(), headers: new Map() });
      continue;
    }
    const current = blocks[blocks.length - 1];
    const index = line.indexOf(':');
    if (current === undefined || index < 0) throw new Error(`bad _headers line: ${line}`);
    current.headers.set(line.slice(0, index).trim().toLowerCase(), line.slice(index + 1).trim());
  }
  return blocks;
}

const block = parseHeaders(read('site/_headers')).find((b) => b.path === '/shop-prospect-diagnosis/*');
const csp = block?.headers.get('content-security-policy') ?? '';
const directive = (name: string): string => csp.split(';').map((p) => p.trim()).find((p) => p.startsWith(`${name} `)) ?? '';

describe('site/_headers', () => {
  // H1 (fails today: the only block is /*, and it is outside the base path)
  it('has a block for the base path and none for the root', () => {
    expect(block).toBeDefined();
    expect(parseHeaders(read('site/_headers')).some((b) => b.path === '/*')).toBe(false);
  });

  it('has a strict CSP', () => {
    expect(directive('default-src')).toBe("default-src 'none'");
    expect(directive('frame-ancestors')).toBe("frame-ancestors 'none'");
    expect(directive('base-uri')).toBe("base-uri 'none'");
    expect(directive('form-action')).toBe("form-action 'none'");
    expect(csp).not.toContain('unsafe-inline');
    expect(csp).not.toContain('unsafe-eval');
    expect(directive('script-src')).toBe('script-src https://static.cloudflareinsights.com');
    expect(directive('connect-src')).toBe('connect-src https://cloudflareinsights.com');
  });

  it('allows the style hosts the pages use', () => {
    const style = directive('style-src');
    for (const file of siteHtmlFiles()) {
      const hosts = readFileSync(file, 'utf8').match(/<link [^>]*href="(https:\/\/[^/"]+)/g) ?? [];
      for (const host of hosts) {
        const origin = host.slice(host.indexOf('href="') + 'href="'.length);
        if (origin === 'https://fonts.gstatic.com') expect(directive('font-src')).toContain(origin);
        else expect(style).toContain(origin);
      }
    }
  });

  it('sends the other security headers and no cookie', () => {
    const headers = block?.headers ?? new Map<string, string>();
    expect(headers.get('strict-transport-security')).toContain('max-age=31536000');
    expect(headers.get('x-content-type-options')).toBe('nosniff');
    expect(headers.get('referrer-policy')).toBe('strict-origin-when-cross-origin');
    expect(headers.get('x-frame-options')).toBe('DENY');
    expect(headers.has('permissions-policy')).toBe(true);
    expect(headers.has('set-cookie')).toBe(false);
  });

  // The site is served under rictaworks.jp, so includeSubDomains would bind every subdomain of the company domain.
  it('does not extend HSTS to subdomains (issue #134)', () => {
    expect(read('site/_headers')).not.toMatch(/includeSubDomains/i);
  });
});
