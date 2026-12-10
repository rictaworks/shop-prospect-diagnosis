// Input rules for the Settings forms (requirements 2, 4.5, 11.4, 11.5). Pure functions: they return a result
// object and never throw on user input. Limits come from config/settings.json (passed in by the caller).
import type { Axis, SenderProfile } from '../../core/types';

export type Parsed<T> = { ok: true; value: T } | { ok: false; reason: string };

export type FormInput = Readonly<Record<string, unknown>>;

export interface SettingsLimits {
  readonly servicePriority: { readonly min: number; readonly max: number };
  readonly serviceDescriptionMaxLength: number;
  readonly senderFieldMaxLength: number;
  readonly bannedPhrase: { readonly maxLength: number; readonly maxCustomCount: number };
}

export interface ServiceEntry {
  readonly axis: Axis;
  readonly priority: number;
  readonly description: string;
}

export interface ServiceDefinitionInput {
  readonly enabled: readonly ServiceEntry[];
  readonly disabled: readonly Axis[];
}

/** Form field names per Core axis. The form uses "return" for the axis stored as "repeat". */
export const SERVICE_AXES: readonly Axis[] = ['discovery', 'selection', 'action', 'return'];

// Form values are strings from a urlencoded body. Anything else (files, repeated fields) is refused.
function textField(form: FormInput, name: string): Parsed<string> {
  const raw = form[name];
  if (raw === undefined) return { ok: true, value: '' };
  if (typeof raw !== 'string') return { ok: false, reason: `${name}:not_text` };
  return { ok: true, value: raw.trim() };
}

export function parseServiceDefinition(form: FormInput, limits: SettingsLimits): Parsed<ServiceDefinitionInput> {
  const enabled: ServiceEntry[] = [];
  const disabled: Axis[] = [];
  for (const axis of SERVICE_AXES) {
    if (form[`enabled_${axis}`] !== 'on') {
      disabled.push(axis);
      continue;
    }
    const priorityText = textField(form, `priority_${axis}`);
    if (!priorityText.ok) return priorityText;
    const descriptionText = textField(form, `description_${axis}`);
    if (!descriptionText.ok) return descriptionText;
    const priority = Number(priorityText.value);
    if (!/^\d+$/.test(priorityText.value) || priority < limits.servicePriority.min || priority > limits.servicePriority.max) {
      return { ok: false, reason: `priority_${axis}:range` };
    }
    if (descriptionText.value.length > limits.serviceDescriptionMaxLength) {
      return { ok: false, reason: `description_${axis}:length` };
    }
    enabled.push({ axis, priority, description: descriptionText.value });
  }
  const priorities = enabled.map((entry) => entry.priority);
  if (new Set(priorities).size !== priorities.length) return { ok: false, reason: 'priority:duplicate' };
  return { ok: true, value: { enabled, disabled } };
}

export function parseSenderProfile(form: FormInput, limits: SettingsLimits): Parsed<SenderProfile> {
  const name = textField(form, 'business_name');
  if (!name.ok) return name;
  const address = textField(form, 'address_or_url');
  if (!address.ok) return address;
  const contact = textField(form, 'contact_url');
  if (!contact.ok) return contact;
  for (const field of [name.value, address.value, contact.value]) {
    if (field.length === 0) return { ok: false, reason: 'sender:empty' };
    if (field.length > limits.senderFieldMaxLength) return { ok: false, reason: 'sender:length' };
  }
  if (!isHttpUrl(contact.value)) return { ok: false, reason: 'contact_url:scheme' };
  return {
    ok: true,
    value: { businessName: name.value, addressOrSourceUrl: address.value, contactUrl: contact.value },
  };
}

function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:';
  } catch {
    return false;
  }
}

export function parseBannedPhrase(form: FormInput, limits: SettingsLimits): Parsed<string> {
  const phrase = textField(form, 'phrase');
  if (!phrase.ok) return phrase;
  if (phrase.value.length === 0) return { ok: false, reason: 'phrase:empty' };
  if (phrase.value.length > limits.bannedPhrase.maxLength) return { ok: false, reason: 'phrase:length' };
  return { ok: true, value: phrase.value };
}
