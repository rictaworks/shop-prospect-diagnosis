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

  it('keeps the place identifier of a Google Maps URL so distinct places do not collide', () => {
    const a = normalizeStoreUrl('https://www.google.com/maps?cid=111&hl=en');
    const b = normalizeStoreUrl('https://www.google.com/maps?cid=222');
    expect(a).not.toBe(b);
    expect(a).toBe('google.com/maps?cid=111');
    expect(normalizeStoreUrl('https://maps.google.com/?cid=111')).not.toBe(normalizeStoreUrl('https://maps.google.com/?cid=222'));
    expect(normalizeStoreUrl('https://www.google.com/maps/search/?api=1&query=x&query_place_id=ChIJa')).toBe(
      'google.com/maps/search?query_place_id=ChIJa',
    );
    expect(normalizeStoreUrl('https://www.google.com/maps?q=Salon+One')).not.toBe(
      normalizeStoreUrl('https://www.google.com/maps?q=Salon+Two'),
    );
  });

  it('still deduplicates the same Maps place whatever the other parameters and their order', () => {
    expect(normalizeStoreUrl('https://google.com/maps?hl=ja&cid=111&utm_source=x#top')).toBe(
      normalizeStoreUrl('http://www.google.com/maps/?cid=111'),
    );
    expect(normalizeStoreUrl('google.com/maps?q=a&cid=1')).toBe(normalizeStoreUrl('google.com/maps?cid=1&q=a'));
  });

  it('keeps dropping the query of other sites', () => {
    expect(normalizeStoreUrl('https://shop.example.jp/?cid=1&q=a')).toBe('shop.example.jp');
  });

  it('gives the same key with and without a trailing dot on the host', () => {
    expect(normalizeStoreUrl('https://example.com./shop')).toBe(normalizeStoreUrl('https://example.com/shop'));
    expect(normalizeStoreUrl('example.com.')).toBe('example.com');
    expect(normalizeStoreUrl('https://www.example.com.:8080/a')).toBe('example.com:8080/a');
  });

  it('treats percent-encoded unreserved characters as the literal character', () => {
    expect(normalizeStoreUrl('https://example.com/%7Euser')).toBe(normalizeStoreUrl('https://example.com/~user'));
    expect(normalizeStoreUrl('https://example.com/%41%2dz')).toBe('example.com/A-z');
  });

  it('uppercases the hex of other escapes and keeps the case of the path', () => {
    expect(normalizeStoreUrl('https://example.com/a%2fb/%e3%81%82')).toBe('example.com/a%2Fb/%E3%81%82');
    expect(normalizeStoreUrl('https://example.com/Shop%7e')).toBe('example.com/Shop~');
  });

  it('throws for scheme-like inputs without // (mailto, tel)', () => {
    expect(() => normalizeStoreUrl('mailto:a@b.com')).toThrow(expect.objectContaining({ code: 'unsupported_scheme' }));
    expect(() => normalizeStoreUrl('tel:+81312345678')).toThrow(expect.objectContaining({ code: 'unsupported_scheme' }));
  });

  it('still accepts a host with a port and no scheme', () => {
    expect(normalizeStoreUrl('example.com:8080/shop')).toBe('example.com:8080/shop');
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
