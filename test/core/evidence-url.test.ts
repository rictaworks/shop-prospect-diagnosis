import { describe, expect, it } from 'vitest';
import { checkEvidenceUrl, ownHostOf, type EvidencePolicy } from '../../src/core/evidence-url';

// Requirements 4.1: evidence URLs are limited to the store's own site, Google Maps, booking sites and SNS
// public pages. Anything else is refused, and nothing is fetched from the URL.
const POLICY: EvidencePolicy = {
  ownHost: 'aoba-hair.example',
  maxLength: 200,
  mapsRules: [
    { host: 'maps.google.com', pathPrefix: '/' },
    { host: 'google.com', pathPrefix: '/maps' },
    { host: 'maps.app.goo.gl', pathPrefix: '/' },
  ],
  bookingRules: [{ host: 'beauty.hotpepper.jp', pathPrefix: '/' }],
  snsRules: [{ host: 'instagram.com', pathPrefix: '/' }],
};

describe('checkEvidenceUrl (requirements 4.1)', () => {
  it('accepts the store own site, including its subdomains and www', () => {
    expect(checkEvidenceUrl('https://aoba-hair.example/contact', POLICY)).toEqual({
      ok: true,
      url: 'https://aoba-hair.example/contact',
    });
    expect(checkEvidenceUrl('https://www.aoba-hair.example/', POLICY).ok).toBe(true);
    expect(checkEvidenceUrl('https://shop.aoba-hair.example/', POLICY).ok).toBe(true);
  });

  it('accepts Google Maps pages, booking pages and SNS public pages', () => {
    expect(checkEvidenceUrl('https://maps.google.com/?cid=1', POLICY).ok).toBe(true);
    expect(checkEvidenceUrl('https://www.google.com/maps/place/Aoba', POLICY).ok).toBe(true);
    expect(checkEvidenceUrl('https://maps.app.goo.gl/abc', POLICY).ok).toBe(true);
    expect(checkEvidenceUrl('https://beauty.hotpepper.jp/slnH000/', POLICY).ok).toBe(true);
    expect(checkEvidenceUrl('https://www.instagram.com/aoba_hair/', POLICY).ok).toBe(true);
  });

  it('refuses a Google page that is not under the maps path', () => {
    expect(checkEvidenceUrl('https://www.google.com/search?q=aoba', POLICY)).toEqual({
      ok: false,
      code: 'host_not_allowed',
    });
  });

  it('refuses other hosts, including look-alike hosts', () => {
    expect(checkEvidenceUrl('https://news.example.jp/article', POLICY).ok).toBe(false);
    expect(checkEvidenceUrl('https://evilinstagram.com/aoba', POLICY).ok).toBe(false);
    expect(checkEvidenceUrl('https://instagram.com.evil.example/', POLICY).ok).toBe(false);
    expect(checkEvidenceUrl('https://aoba-hair.example.evil.example/', POLICY).ok).toBe(false);
  });

  it('refuses schemes other than http and https', () => {
    expect(checkEvidenceUrl('javascript:alert(1)', POLICY)).toEqual({ ok: false, code: 'unsupported_scheme' });
    expect(checkEvidenceUrl('ftp://aoba-hair.example/', POLICY)).toEqual({ ok: false, code: 'unsupported_scheme' });
  });

  it('refuses URLs with credentials, non-public hosts and malformed input', () => {
    expect(checkEvidenceUrl('https://user:pw@aoba-hair.example/', POLICY)).toEqual({ ok: false, code: 'credentials' });
    expect(checkEvidenceUrl('http://localhost/', { ...POLICY, ownHost: 'localhost' })).toEqual({
      ok: false,
      code: 'not_public_host',
    });
    expect(checkEvidenceUrl('http://127.0.0.1/', { ...POLICY, ownHost: '127.0.0.1' })).toEqual({
      ok: false,
      code: 'not_public_host',
    });
    expect(checkEvidenceUrl('https://[::1]/', { ...POLICY, ownHost: '[::1]' })).toEqual({
      ok: false,
      code: 'not_public_host',
    });
    expect(checkEvidenceUrl('not a url', POLICY)).toEqual({ ok: false, code: 'invalid' });
  });

  it('reports a missing value and a value over the length limit', () => {
    expect(checkEvidenceUrl('   ', POLICY)).toEqual({ ok: false, code: 'missing' });
    expect(checkEvidenceUrl(`https://aoba-hair.example/${'a'.repeat(200)}`, POLICY)).toEqual({
      ok: false,
      code: 'too_long',
    });
  });

  it('has no own-site match when the store identity is a map URL', () => {
    expect(checkEvidenceUrl('https://aoba-hair.example/', { ...POLICY, ownHost: null }).ok).toBe(false);
  });
});

describe('ownHostOf', () => {
  it('returns the host of a normalized store URL without port or path', () => {
    expect(ownHostOf('aoba-hair.example/menu')).toBe('aoba-hair.example');
    expect(ownHostOf('shop.example:8443')).toBe('shop.example');
  });
});
