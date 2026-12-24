import contactEmailLimits from '../../config/contact-email.json';
import devIdentity from '../../config/site-identity.dev.json';
import type { AppEnv } from './env';

export type ContactEmailCode = 'CONTACT_EMAIL_MISSING' | 'CONTACT_EMAIL_INVALID';

// The message is the code. The stop page logs it and does not stop on it (footerContactEmail).
export class ContactEmailError extends Error {
  readonly code: ContactEmailCode;

  constructor(code: ContactEmailCode) {
    super(code);
    this.name = 'ContactEmailError';
    this.code = code;
  }
}

// The same rule as EMAIL_RULE in scripts/site-identity.mjs, which checks operator.json before deploy.
const EMAIL_RULE = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/;
const MAX_LENGTH = contactEmailLimits.maxLength;

// The only place CONTACT_EMAIL is read and validated (issue #198). It is the operator's contact address shown on the
// stop page. Production: required; a missing or empty value is an explicit error. Development: unset uses the
// development identity in config/site-identity.dev.json. An invalid value is an explicit error in both environments.
// There is no fallback to another address.
export function resolveContactEmail(raw: string | undefined, appEnv: AppEnv): string {
  if (raw === undefined || raw === '') {
    if (appEnv === 'development') return devIdentity.contactEmail;
    throw new ContactEmailError('CONTACT_EMAIL_MISSING');
  }
  if (raw.length > MAX_LENGTH || !EMAIL_RULE.test(raw)) throw new ContactEmailError('CONTACT_EMAIL_INVALID');
  return raw;
}

export type FooterContactEmail = { email: string } | { code: ContactEmailCode };

// The stop page footer is the only reader of CONTACT_EMAIL on the stop request path (issue #200). A missing or invalid
// value is returned as its code instead of thrown, so the stop request is never blocked by the footer. The caller logs
// the code and renders the footer without an address. Any other error is not caught here.
export function footerContactEmail(raw: string | undefined, appEnv: AppEnv): FooterContactEmail {
  try {
    return { email: resolveContactEmail(raw, appEnv) };
  } catch (error) {
    if (error instanceof ContactEmailError) return { code: error.code };
    throw error;
  }
}
