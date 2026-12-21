import devIdentity from '../../config/site-identity.dev.json';
import type { AppEnv } from './env';

export type ContactEmailCode = 'CONTACT_EMAIL_MISSING' | 'CONTACT_EMAIL_INVALID';

// The message is the code, so the 500 log line carries it (failureCodeOf in index.tsx).
export class ContactEmailError extends Error {
  constructor(code: ContactEmailCode) {
    super(code);
    this.name = 'ContactEmailError';
  }
}

// The same rule as EMAIL_RULE in scripts/site-identity.mjs, which checks operator.json before deploy.
const EMAIL_RULE = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/;
const MAX_LENGTH = 254;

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
