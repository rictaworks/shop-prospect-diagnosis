// Operator identity for the static site (issue #192). Pure helpers shared by scripts/build-site.mjs and
// scripts/operator-config.mjs: the rules for the four identity keys of operator.json, the substitution of the
// {{TOKEN}} placeholders in site/, and the check that no placeholder is left. It reads one file, config/contact-email.json
// (the length limit the app uses too, issue #200), and no environment variable.
// A value that is missing or has the wrong format is an explicit error; nothing falls back to another value.

import { readFileSync } from 'node:fs';

const CONTACT_EMAIL_LIMITS = JSON.parse(readFileSync(new URL('../config/contact-email.json', import.meta.url), 'utf8'));

const NAME_RULE = /^[^<>"'&\u0000-\u001f\u007f]{1,80}$/;
const EMAIL_RULE = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/;
const HTTPS_URL_RULE = /^https:\/\/[a-z0-9-]+(\.[a-z0-9-]+)+(\/[A-Za-z0-9._~-]+)*$/;

/** The four identity values: the operator.json key, the placeholder in site/ and the key of the development file. */
export const IDENTITY_FIELDS = Object.freeze([
  { key: 'siteOperatorName', token: 'SITE_OPERATOR_NAME', field: 'operatorName', rule: NAME_RULE },
  {
    key: 'siteContactEmail',
    token: 'SITE_CONTACT_EMAIL',
    field: 'contactEmail',
    rule: EMAIL_RULE,
    maxLength: CONTACT_EMAIL_LIMITS.maxLength,
  },
  { key: 'siteOperatorUrl', token: 'SITE_OPERATOR_URL', field: 'operatorUrl', rule: HTTPS_URL_RULE },
  { key: 'siteSourceUrl', token: 'SITE_SOURCE_URL', field: 'sourceUrl', rule: HTTPS_URL_RULE },
]);

const PLACEHOLDER = /\{\{([A-Za-z0-9_]+)\}\}/g;

export class SiteIdentityError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

/** null when the value is usable; otherwise 'missing' (absent or blank) or 'invalid' (wrong format). */
export function identityValueProblem(entry, value) {
  if (typeof value !== 'string' || value.trim() === '') return 'missing';
  if (value !== value.trim() || !entry.rule.test(value)) return 'invalid';
  if (entry.maxLength !== undefined && value.length > entry.maxLength) return 'invalid';
  return null;
}

/** Validates a set of values (keys of operator.json, or the fields of the development file) and returns them by field. */
function identityFrom(values, lookup, codes) {
  const identity = {};
  for (const entry of IDENTITY_FIELDS) {
    const name = lookup(entry);
    const value = values[name];
    const problem = identityValueProblem(entry, value);
    if (problem === 'missing') throw new SiteIdentityError(codes.missing, `${codes.source} needs a value for ${name}`);
    if (problem === 'invalid')
      throw new SiteIdentityError(codes.invalid, `the value of ${name} in ${codes.source} has the wrong format`);
    identity[entry.token] = value;
  }
  return Object.freeze(identity);
}

/** The identity from operator.json (the parsed object). Production builds use only this. */
export function identityFromOperator(operator) {
  return identityFrom(operator, (entry) => entry.key, {
    missing: 'SITE_IDENTITY_VALUE_MISSING',
    invalid: 'SITE_IDENTITY_VALUE_INVALID',
    source: 'operator.json',
  });
}

/** The identity from the development file (config/site-identity.dev.json). Only development and test builds use it. */
export function identityFromDevelopment(development) {
  return identityFrom(development, (entry) => entry.field, {
    missing: 'SITE_IDENTITY_DEV_INVALID',
    invalid: 'SITE_IDENTITY_DEV_INVALID',
    source: 'config/site-identity.dev.json',
  });
}

/** Replaces every known placeholder. Unknown placeholders are left for unresolvedTokens to report. */
export function substituteTokens(text, identity) {
  return text.replace(PLACEHOLDER, (whole, name) => (Object.hasOwn(identity, name) ? identity[name] : whole));
}

/** The placeholders still present in the text, without duplicates. */
export function unresolvedTokens(text) {
  return [...new Set([...text.matchAll(PLACEHOLDER)].map((match) => match[0]))];
}
