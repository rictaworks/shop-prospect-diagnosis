import { describe, expect, it } from 'vitest';
import { normalizeStoreUrl, resolveStoreUrl, StoreUrlError } from '../../src/core/url';

// requirements.md 4.2: scheme, www., trailing slash, query and fragment are removed; host is lowercased.
// The Google Maps store URL is normalized the same way, and the store's own site wins when present.

describe('normalizeStoreUrl', () => {
  it('removes scheme, www., trailing slash, query and fragment and lowercases the host', () => {
    expect(normalizeStoreUrl('https://WWW.Example.COM/shop/?utm=1#top')).toBe('example.com/shop');
  });

  it('treats http and https as the same store', () => {
    expect(normalizeStoreUrl('http://example.com/shop')).toBe(normalizeStoreUrl('https://example.com/shop'));
  });

  it('removes a trailing slash from a root URL', () => {
    expect(normalizeStoreUrl('https://example.com/')).toBe('example.com');
  });

  it('keeps the case of the path', () => {
    expect(normalizeStoreUrl('https://example.com/Shop-A')).toBe('example.com/Shop-A');
  });

  it('accepts an input without a scheme', () => {
    expect(normalizeStoreUrl('example.com/shop/')).toBe('example.com/shop');
  });

  it('trims surrounding whitespace', () => {
    expect(normalizeStoreUrl('  https://example.com/shop  ')).toBe('example.com/shop');
  });

  it('normalizes a Google Maps store URL the same way', () => {
    expect(normalizeStoreUrl('https://www.google.com/maps/place/Shop/?hl=ja#x')).toBe(
      'google.com/maps/place/Shop',
    );
  });

  it('throws an explicit error for an empty input', () => {
    expect(() => normalizeStoreUrl('   ')).toThrow(StoreUrlError);
    expect(() => normalizeStoreUrl('   ')).toThrow(expect.objectContaining({ code: 'empty' }));
  });

  it('throws for an input that is not a URL', () => {
    expect(() => normalizeStoreUrl('https://exa mple.com')).toThrow(
      expect.objectContaining({ code: 'invalid' }),
    );
  });

  it('throws for a scheme other than http or https', () => {
    expect(() => normalizeStoreUrl('ftp://example.com/shop')).toThrow(
      expect.objectContaining({ code: 'unsupported_scheme' }),
    );
  });
});

describe('resolveStoreUrl', () => {
  it('prefers the own site URL over the Google Maps URL', () => {
    expect(
      resolveStoreUrl({
        ownSiteUrl: 'https://www.example.com/',
        mapsUrl: 'https://www.google.com/maps/place/Shop',
      }),
    ).toBe('example.com');
  });

  it('uses the Google Maps URL when there is no own site', () => {
    expect(
      resolveStoreUrl({ ownSiteUrl: null, mapsUrl: 'https://www.google.com/maps/place/Shop/' }),
    ).toBe('google.com/maps/place/Shop');
  });

  it('treats a blank own site URL as absent', () => {
    expect(
      resolveStoreUrl({ ownSiteUrl: '   ', mapsUrl: 'https://www.google.com/maps/place/Shop' }),
    ).toBe('google.com/maps/place/Shop');
  });

  it('throws when neither URL is present', () => {
    expect(() => resolveStoreUrl({ ownSiteUrl: null, mapsUrl: null })).toThrow(
      expect.objectContaining({ code: 'no_store_url' }),
    );
  });

  it('throws when the own site URL is invalid instead of silently using the Maps URL', () => {
    expect(() =>
      resolveStoreUrl({ ownSiteUrl: 'ftp://example.com', mapsUrl: 'https://www.google.com/maps/place/Shop' }),
    ).toThrow(expect.objectContaining({ code: 'unsupported_scheme' }));
  });
});
