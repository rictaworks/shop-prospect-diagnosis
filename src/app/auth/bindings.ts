import type { AppVariables, Bindings } from '../env';

// Secrets and keys for sign-in. Values come from the platform secret store or .dev.vars (never committed).
export type AuthBindings = {
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  SESSION_SECRET?: string;
  TURNSTILE_SITE_KEY?: string;
  TURNSTILE_SECRET_KEY?: string;
};

export type AuthEnvironment = { Bindings: Bindings & AuthBindings; Variables: AppVariables };

// A missing or empty binding fails explicitly. There is no default value and no bypass.
export function requireBinding(value: string | undefined, name: string): string {
  if (value === undefined || value.length === 0) throw new Error(`${name}_MISSING`);
  return value;
}
