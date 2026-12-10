import type { FC } from "hono/jsx";
import type { Axis, SenderProfile, ServiceCatalog } from "../../core/types";
import type { MemberRow } from "../auth/repository";
import { BYOK_STORAGE_KEYS } from "../byok/keys";
import { GEMINI_MODEL_PATTERN, SETTINGS_CONFIG } from "../settings/config";
import { SERVICE_AXES } from "../settings/validate";
import type { Shell } from "./render";
import { AppPage, classes, EXTERNAL_LINK_REL, roleLabel } from "./render";

// Settings screen (requirements 2, 11.3, 11.5, app-ui/Settings.dc.html). Workspace sections render for Owners only.
// Personal AI keys render for everyone; their inputs carry no name attribute, so they cannot be posted.

export type SettingsFlash = "service" | "sender" | "phrase";

export interface OwnerSettingsData {
  readonly offerings: ServiceCatalog;
  readonly sender: SenderProfile | null;
  readonly customPhrases: readonly string[];
  readonly members: readonly MemberRow[];
}

export interface SettingsPageProps {
  readonly shell: Shell;
  readonly workspace: { readonly id: string; readonly name: string };
  readonly isOwner: boolean;
  readonly owner: OwnerSettingsData | null;
  readonly flash: SettingsFlash | undefined;
  readonly defaultPhrases: readonly string[];
}

const FLASH_KEYS: Readonly<Record<SettingsFlash, string>> = {
  service: "settings.saved.service",
  sender: "settings.saved.sender",
  phrase: "settings.saved.phrase",
};

// Axis label and help keys per Core axis, in the order of app-ui/Settings.dc.html.
const AXIS_KEYS: Readonly<Record<Axis, { label: string; help: string }>> = {
  discovery: { label: "axis.discovery", help: "axis.discovery.help" },
  selection: { label: "axis.selection", help: "axis.selection.help" },
  action: { label: "axis.action", help: "axis.action.help" },
  return: { label: "axis.return", help: "axis.return.help" },
};

// Layout values from app-ui/Settings.dc.html. Each declaration is on its own line (CSP forbids style attributes).
const SETTINGS_STYLES = `
.settings-stack { display: grid; gap: 24px; max-width: 1040px; }
.settings-section { display: grid; gap: 16px; }
.settings-section.is-owner-only { border-color: #0a1628; }
.settings-help { margin: 0; font-size: 13px; color: #4a5b78; }
.settings-table-wrap { overflow-x: auto; }
.settings-table { width: 100%; border-collapse: separate; border-spacing: 0; font-size: 14px; }
.settings-table th, .settings-table td { padding: 12px; border-bottom: 1px solid #eef1f6; vertical-align: middle; text-align: left; }
.settings-table th { font-weight: 500; }
.settings-table tbody tr:last-child td, .settings-table tbody tr:last-child th { border-bottom: 0; }
.axis-toggle { display: flex; align-items: center; gap: 10px; min-height: 44px; }
.axis-toggle input { width: 20px; height: 20px; accent-color: #0a1628; }
.axis-help { font-size: 12px; color: #4a5b78; font-weight: 400; }
.field-small { width: 72px; }
.field-wide { width: 100%; resize: vertical; }
.field-block { display: grid; gap: 6px; flex: 1 1 300px; }
.field-block label { font-size: 13px; font-weight: 500; }
.field-row { display: flex; flex-wrap: wrap; gap: 16px; }
.field-note { font-size: 12px; color: #4a5b78; margin: 6px 0 0; }
.chip-list { display: flex; flex-wrap: wrap; gap: 8px; list-style: none; padding: 0; margin: 0; }
.chip { display: inline-block; padding: 3px 10px; border-radius: 999px; background: #e6ecf5; font-size: 12px; font-weight: 500; }
.chip-custom { background: #ffffff; border: 1px solid #0a1628; }
.action-row { display: flex; flex-wrap: wrap; gap: 12px; align-items: flex-end; }
.link-row { display: flex; flex-wrap: wrap; gap: 20px; font-size: 13px; }
.byok-status { min-height: 24px; margin: 0; font-size: 13px; font-weight: 500; }
.confirm { display: grid; gap: 12px; padding: 16px; border-radius: 10px; background: #f5f7fa; }
.confirm[hidden] { display: none; }
.sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
`;

function flashMessage(t: Shell["t"], flash: SettingsFlash | undefined) {
  if (flash === undefined) return null;
  return (
    <p role="status" class="badge">
      {t(FLASH_KEYS[flash])}
    </p>
  );
}

const OwnerServiceSection: FC<{
  shell: Shell;
  workspaceId: string;
  offerings: ServiceCatalog;
}> = ({ shell, workspaceId, offerings }) => {
  const t = shell.t;
  const { min, max } = SETTINGS_CONFIG.servicePriority;
  return (
    <section
      class={classes("card", "settings-section", "is-owner-only")}
      aria-labelledby="service-heading"
    >
      <h2 id="service-heading" class="section-title">
        {t("settings.service.heading")}
      </h2>
      <p class="settings-help">{t("settings.service.help")}</p>
      <form
        method="post"
        action={`/workspaces/${workspaceId}/settings/service`}
        class="settings-section"
      >
        <div class="settings-table-wrap">
          <table class="settings-table">
            <thead>
              <tr>
                <th scope="col">{t("settings.service.axis")}</th>
                <th scope="col">{t("settings.service.priority")}</th>
                <th scope="col">{t("settings.service.description")}</th>
              </tr>
            </thead>
            <tbody>
              {SERVICE_AXES.map((axis, index) => {
                const offering = offerings.find((row) => row.axis === axis);
                const keys = AXIS_KEYS[axis];
                const label = t(keys.label);
                const priority = offering?.priority ?? index + 1;
                const description = offering?.description ?? "";
                return (
                  <tr>
                    <th scope="row">
                      <label class="axis-toggle">
                        <input
                          type="checkbox"
                          name={`enabled_${axis}`}
                          checked={offering !== undefined}
                        />
                        <span>{label}</span>
                      </label>
                      <div class="axis-help">{t(keys.help)}</div>
                    </th>
                    <td>
                      <label class="sr-only" for={`priority_${axis}`}>
                        {label} {t("settings.service.priority")}
                      </label>
                      <input
                        id={`priority_${axis}`}
                        type="number"
                        name={`priority_${axis}`}
                        min={min}
                        max={max}
                        value={String(priority)}
                        class={classes("field", "field-small")}
                      />
                    </td>
                    <td>
                      <label class="sr-only" for={`description_${axis}`}>
                        {label} {t("settings.service.description")}
                      </label>
                      <textarea
                        id={`description_${axis}`}
                        name={`description_${axis}`}
                        rows={2}
                        maxlength={SETTINGS_CONFIG.serviceDescriptionMaxLength}
                        class={classes("field", "field-wide")}
                      >
                        {description}
                      </textarea>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <div>
          <button type="submit" class="button">
            {t("settings.service.save")}
          </button>
        </div>
      </form>
    </section>
  );
};

const OwnerSenderSection: FC<{
  shell: Shell;
  workspaceId: string;
  sender: SenderProfile | null;
}> = ({ shell, workspaceId, sender }) => {
  const t = shell.t;
  const maxLength = SETTINGS_CONFIG.senderFieldMaxLength;
  return (
    <section
      class={classes("card", "settings-section", "is-owner-only")}
      aria-labelledby="sender-heading"
    >
      <h2 id="sender-heading" class="section-title">
        {t("settings.sender.heading")}
      </h2>
      <form
        method="post"
        action={`/workspaces/${workspaceId}/settings/sender`}
        class="settings-section"
      >
        <div class="field-row">
          <div class="field-block">
            <label for="sender-business-name">
              {t("settings.sender.businessName")}
            </label>
            <input
              id="sender-business-name"
              name="business_name"
              type="text"
              maxlength={maxLength}
              required
              class="field"
              value={sender?.businessName ?? ""}
            />
          </div>
          <div class="field-block">
            <label for="sender-address">{t("settings.sender.address")}</label>
            <input
              id="sender-address"
              name="address_or_url"
              type="text"
              maxlength={maxLength}
              required
              class="field"
              placeholder="https://"
              value={sender?.addressOrSourceUrl ?? ""}
            />
          </div>
          <div class="field-block">
            <label for="sender-contact">{t("settings.sender.contact")}</label>
            <input
              id="sender-contact"
              name="contact_url"
              type="url"
              maxlength={maxLength}
              required
              class="field"
              placeholder="https://"
              value={sender?.contactUrl ?? ""}
            />
          </div>
        </div>
        <p class="field-note">{t("settings.sender.note")}</p>
        <div>
          <button type="submit" class="button">
            {t("settings.sender.save")}
          </button>
        </div>
      </form>
    </section>
  );
};

const OwnerPhraseSection: FC<{
  shell: Shell;
  workspaceId: string;
  defaults: readonly string[];
  custom: readonly string[];
}> = ({ shell, workspaceId, defaults, custom }) => {
  const t = shell.t;
  return (
    <section
      class={classes("card", "settings-section", "is-owner-only")}
      aria-labelledby="phrases-heading"
    >
      <h2 id="phrases-heading" class="section-title">
        {t("settings.phrases.heading")}
      </h2>
      <p class="settings-help">{t("settings.phrases.help")}</p>
      <ul class="chip-list" aria-label={t("settings.phrases.heading")}>
        {defaults.map((phrase) => (
          <li class="chip">{phrase}</li>
        ))}
        {custom.map((phrase) => (
          <li class={classes("chip", "chip-custom")}>
            {phrase} <span class="muted">{t("settings.phrases.custom")}</span>
          </li>
        ))}
      </ul>
      <form
        method="post"
        action={`/workspaces/${workspaceId}/settings/banned-phrases`}
        class="action-row"
      >
        <div class="field-block">
          <label for="banned-phrase">{t("settings.phrases.addLabel")}</label>
          <input
            id="banned-phrase"
            name="phrase"
            type="text"
            maxlength={SETTINGS_CONFIG.bannedPhrase.maxLength}
            required
            class="field"
          />
        </div>
        <button type="submit" class="button-secondary">
          {t("settings.phrases.add")}
        </button>
      </form>
    </section>
  );
};

const OwnerMembersSection: FC<{
  shell: Shell;
  workspaceId: string;
  members: readonly MemberRow[];
}> = ({ shell, workspaceId, members }) => {
  const t = shell.t;
  return (
    <section
      class={classes("card", "settings-section", "is-owner-only")}
      aria-labelledby="members-heading"
    >
      <h2 id="members-heading" class="section-title">
        {t("settings.members.heading")}
      </h2>
      <div class="settings-table-wrap">
        <table class="settings-table">
          <thead>
            <tr>
              <th scope="col">{t("members.name")}</th>
              <th scope="col">{t("members.role")}</th>
              <th scope="col">{t("members.joined")}</th>
            </tr>
          </thead>
          <tbody>
            {members.map((member) => (
              <tr>
                <th scope="row">{member.displayName}</th>
                <td>{roleLabel(t, member.role)}</td>
                <td>{member.joinedAt}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p>
        <a class="button-secondary" href={`/workspaces/${workspaceId}/members`}>
          {t("settings.members.manage")}
        </a>
      </p>
    </section>
  );
};

// The browser script (src/app/static/byok-client.ts) reads its labels and the storage key from these attributes.
const PersonalAiKeysSection: FC<{ shell: Shell }> = ({ shell }) => {
  const t = shell.t;
  const byok = SETTINGS_CONFIG.byok;
  return (
    <section
      id="byok-settings"
      class={classes("card", "settings-section")}
      aria-labelledby="byok-heading"
      data-key-gemini={BYOK_STORAGE_KEYS.geminiKey}
      data-key-gemini-model={BYOK_STORAGE_KEYS.geminiModel}
      data-key-jev={BYOK_STORAGE_KEYS.jevKey}
      data-model-pattern={GEMINI_MODEL_PATTERN}
      data-model-max={String(byok.modelNameMaxLength)}
      data-label-saved={t("settings.byok.status.saved")}
      data-label-none={t("settings.byok.status.none")}
      data-label-done={t("settings.byok.status.done")}
      data-label-cleared={t("settings.byok.status.cleared")}
      data-label-model-invalid={t("settings.byok.status.modelInvalid")}
      data-label-unavailable={t("settings.byok.status.unavailable")}
    >
      <div>
        <h2 id="byok-heading" class="section-title">
          {t("settings.byok.heading")}
        </h2>
        <p class="settings-help">{t("settings.byok.help")}</p>
      </div>
      <div class="field-row">
        <div class="field-block">
          <label for="byok-gemini-key">{t("settings.byok.geminiKey")}</label>
          <input
            id="byok-gemini-key"
            type="password"
            autocomplete="off"
            spellcheck={false}
            class="field"
          />
          <span class="field-note">
            {t("settings.byok.geminiKeyUse")}{" "}
            <span data-provider-status="gemini">
              {t("settings.byok.status.none")}
            </span>
          </span>
        </div>
        <div class="field-block">
          <label for="byok-gemini-model">
            {t("settings.byok.geminiModel")}
          </label>
          <input
            id="byok-gemini-model"
            type="text"
            autocomplete="off"
            spellcheck={false}
            maxlength={byok.modelNameMaxLength}
            class="field"
          />
        </div>
      </div>
      <div class="field-row">
        <div class="field-block">
          <label for="byok-jev-key">{t("settings.byok.jevKey")}</label>
          <input
            id="byok-jev-key"
            type="password"
            autocomplete="off"
            spellcheck={false}
            class="field"
          />
          <span class="field-note">
            {t("settings.byok.jevKeyUse")}{" "}
            <span data-provider-status="jev">
              {t("settings.byok.status.none")}
            </span>
          </span>
        </div>
      </div>
      <nav class="link-row" aria-label={t("settings.byok.pricing")}>
        <a href={byok.providers.gemini.pricingUrl}>
          {t("settings.byok.geminiPricing")}
        </a>
        <a href={byok.providers.jev.pricingUrl}>
          {t("settings.byok.jevPricing")}
        </a>
      </nav>
      <nav class="link-row" aria-label={t("settings.byok.dataUse")}>
        <a href="/settings/ai-terms/gemini">
          {t("settings.byok.geminiDataUse")}
        </a>
        <a href="/settings/ai-terms/jev">{t("settings.byok.jevDataUse")}</a>
      </nav>
      <p class="settings-help">{t("settings.byok.terms")}</p>
      <p class="settings-help">{t("settings.byok.limitNote")}</p>
      <div class="action-row">
        <button type="button" id="byok-save" class="button">
          {t("settings.byok.save")}
        </button>
        <button type="button" id="byok-clear" class="button-secondary">
          {t("settings.byok.clear")}
        </button>
      </div>
      <div id="byok-clear-confirm" class="confirm" hidden>
        <p class="settings-help">{t("settings.byok.clearConfirm")}</p>
        <div class="action-row">
          <button type="button" id="byok-clear-confirm-button" class="button">
            {t("settings.byok.clearConfirmButton")}
          </button>
          <button type="button" id="byok-clear-cancel" class="button-secondary">
            {t("settings.byok.cancel")}
          </button>
        </div>
      </div>
      <p id="byok-status" class="byok-status" role="status"></p>
      <script defer src="/assets/byok-client.js"></script>
    </section>
  );
};

// Provider data-use page (requirements 11.3). Any signed-in user can read it; it has no form and no key.
export type AiTermsProvider = "gemini" | "jev";

export interface AiTermsPageProps {
  readonly shell: Shell;
  readonly provider: AiTermsProvider;
}

const AiTermsSection: FC<{
  shell: Shell;
  heading: string;
  body: string;
  sends: string;
  training: string;
  termsUrl: string;
}> = ({ shell, heading, body, sends, training, termsUrl }) => {
  const t = shell.t;
  return (
    <section
      class={classes("card", "settings-section")}
      aria-labelledby="ai-terms-provider-heading"
    >
      <h2 id="ai-terms-provider-heading" class="section-title">
        {heading}
      </h2>
      <p class="settings-help">{body}</p>
      <p class="settings-help">{sends}</p>
      <p class="settings-help">{training}</p>
      <p>
        <a href={termsUrl} target="_blank" rel={EXTERNAL_LINK_REL}>
          {t("settings.terms.readTerms")}
        </a>
      </p>
    </section>
  );
};

export const AiTermsPage: FC<AiTermsPageProps> = ({ shell, provider }) => {
  const t = shell.t;
  const termsUrl = SETTINGS_CONFIG.byok.providers[provider].termsUrl;
  const heading =
    provider === "gemini"
      ? t("settings.terms.gemini.heading")
      : t("settings.terms.jev.heading");
  const body =
    provider === "gemini"
      ? t("settings.terms.gemini.body")
      : t("settings.terms.jev.body");
  const sends =
    provider === "gemini"
      ? t("settings.terms.gemini.sends")
      : t("settings.terms.jev.sends");
  const training =
    provider === "gemini"
      ? t("settings.terms.gemini.training")
      : t("settings.terms.jev.training");
  return (
    <AppPage
      title={t("settings.terms.title")}
      shell={shell}
      activePath="/settings"
    >
      <h1>{t("settings.terms.heading")}</h1>
      <div class="underline"></div>
      <div class="settings-stack">
        <section class={classes("card", "settings-section")}>
          <p class="settings-help">{t("settings.terms.intro")}</p>
          <p class="settings-help">{t("settings.terms.notProvided")}</p>
          <p>
            <a href="/settings">{t("settings.terms.back")}</a>
          </p>
        </section>
        <AiTermsSection
          shell={shell}
          heading={heading}
          body={body}
          sends={sends}
          training={training}
          termsUrl={termsUrl}
        />
      </div>
    </AppPage>
  );
};

export const SettingsPage: FC<SettingsPageProps> = ({
  shell,
  workspace,
  isOwner,
  owner,
  flash,
  defaultPhrases,
}) => {
  const t = shell.t;
  return (
    <AppPage
      title={t("settings.title")}
      shell={shell}
      activePath="/settings"
      workspaceId={workspace.id}
    >
      <style
        nonce={shell.nonce}
        dangerouslySetInnerHTML={{ __html: SETTINGS_STYLES }}
      />
      <h1>{t("settings.heading")}</h1>
      <div class="underline"></div>
      <header class="settings-section">
        <p class="settings-help">{t("settings.intro")}</p>
        <p class="settings-help">{workspace.name}</p>
        {flashMessage(t, flash)}
      </header>
      <div class="settings-stack">
        {isOwner && owner !== null ? (
          <>
            <OwnerServiceSection
              shell={shell}
              workspaceId={workspace.id}
              offerings={owner.offerings}
            />
            <OwnerSenderSection
              shell={shell}
              workspaceId={workspace.id}
              sender={owner.sender}
            />
            <OwnerPhraseSection
              shell={shell}
              workspaceId={workspace.id}
              defaults={defaultPhrases}
              custom={owner.customPhrases}
            />
            <OwnerMembersSection
              shell={shell}
              workspaceId={workspace.id}
              members={owner.members}
            />
          </>
        ) : null}
        <PersonalAiKeysSection shell={shell} />
      </div>
    </AppPage>
  );
};
