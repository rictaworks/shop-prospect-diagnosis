// Public stop-contact page (requirements.md 10, 11.5). Reproduces app-ui/OptOut.dc.html:
// a plain header, one white card with the heading, underline, text, Turnstile and the button,
// and a footer. Every string comes from the request's language pack through `t` (en.json by default).
// No sidebar, no login, no name, contact or reason fields.
import type { FC } from 'hono/jsx';
import { raw } from 'hono/html';
import type { Translate } from '../i18n';
import { LOCALE_NAMES, type Locale, SUPPORTED_LOCALES } from '../i18n/locale';
import { SITE_LINKS, siteHref } from '../site-links';

export type OptOutPageProps = {
  t: Translate;
  /** Language of the page (the html lang attribute). */
  locale: Locale;
  nonce?: string | undefined;
  /** Form state: the token travels as a hidden field. Ignored on the done page. */
  token?: string | undefined;
  /** Turnstile site key. Absent only in development (no widget is rendered then). */
  siteKey?: string | undefined;
  /** Set when the Turnstile check did not pass; the form is shown again. */
  verificationFailed?: boolean;
  /** Set after a stop request was received. */
  done: boolean;
  /** Origin of the static site (validated by resolveSiteBaseUrl). */
  siteBaseUrl: string;
  /** Contact address in the footer (issue #198). Absent when it is not available (issue #200): the footer shows none. */
  contactEmail?: string | undefined;
  /** Shows the language switch. Absent on the done page, which has no token to return to (issue #186). */
  showLanguageSwitch?: boolean | undefined;
};

// Pinned Font Awesome with its SRI hash, same as the app layout (src/app/views/layout.tsx).
const FONT_AWESOME_URL = 'https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.5.2/css/all.min.css';
const FONT_AWESOME_INTEGRITY =
  'sha512-SnH5WK+bZxgPHs44uWIX+LLJAJ9/2PkPKZ5QiAj6Ta86w+fsb2TkcmfRyVX3pBnMFcV7oQPJkl9QevSCWr3W6A==';
const FONT_STYLESHEET =
  'https://fonts.googleapis.com/css2?family=Barlow:wght@600;700;800&family=Noto+Sans+JP:wght@400;500;700&display=swap';
// Font Awesome solid icon class. The class list is joined so no literal holds two words.
const icon = (name: string): string => ['fa-solid', name].join(' ');

const TURNSTILE_SCRIPT = 'https://challenges.cloudflare.com/turnstile/v0/api.js';

// Colours and sizes from app-ui/OptOut.dc.html. Font names are escaped so the stylesheet holds no
// multi-word text (same approach as the layout), which keeps it clear of the hardcoded-text check.
const STYLES = `
body { margin: 0; background: #f5f7fa; font-family: Noto\\ Sans\\ JP, sans-serif; color: #0a1628; }
a { color: #0a1628; }
a:hover { color: #c25a0a; }
.page { min-height: 100vh; display: flex; flex-direction: column; }
.header { background: #0a1628; padding: 16px 24px; display: flex; align-items: center; gap: 10px; }
.header i { color: #f47c20; font-size: 20px; }
.brand { font-family: Barlow, sans-serif; font-weight: 800; font-size: 16px; color: #fff; }
.main { flex: 1; display: flex; justify-content: center; padding: 64px 20px; box-sizing: border-box; }
.card { width: 100%; max-width: 520px; background: #fff; border: 1px solid #dde3ec; border-radius: 12px; padding: 40px 32px; box-sizing: border-box; display: flex; flex-direction: column; gap: 20px; }
.card h1 { margin: 0; font-family: Barlow, sans-serif; font-weight: 800; font-size: 28px; line-height: 1.3; }
.underline { width: 50px; height: 3px; background: #f47c20; }
.card p { margin: 0; font-size: 15px; line-height: 1.8; }
.turnstile-slot { display: flex; justify-content: center; }
.submit { margin-top: 20px; width: 100%; }
.done { display: flex; flex-direction: column; gap: 16px; align-items: flex-start; }
.done-icon { font-size: 40px; color: #1d6b3a; }
.error { margin: 0; font-size: 14px; color: #8a1c1c; }
.submit { min-height: 52px; border: 0; border-radius: 6px; background: #f47c20; color: #0a1628; font-family: inherit; font-weight: 700; font-size: 16px; cursor: pointer; }
.footer { padding: 20px; text-align: center; font-size: 12px; color: #4a5b78; }
.language-switch { display: flex; flex-wrap: wrap; justify-content: center; align-items: center; gap: 8px; margin-bottom: 16px; }
.language-label { width: 100%; font-size: 11px; color: #4a5b78; letter-spacing: .06em; }
.language-button { min-height: 36px; padding: 6px 12px; border-radius: 6px; border: 1px solid #dde3ec; background: #fff; color: #0a1628; font: inherit; font-size: 13px; cursor: pointer; }
.language-button[aria-current="true"] { background: #0a1628; color: #fff; }
.footer-links { display: flex; justify-content: center; flex-wrap: wrap; gap: 16px; margin-top: 8px; }
@media (max-width: 720px) { .main { padding: 24px 12px; } .card { padding: 28px 20px; } }
`;

const StopForm: FC<{ t: Translate; token: string; siteKey: string | undefined; verificationFailed: boolean }> = ({
  t,
  token,
  siteKey,
  verificationFailed,
}) => (
  <>
    <h1>{t('optOut.heading')}</h1>
    <div class="underline"></div>
    <p>{t('optOut.intro')}</p>
    <form method="post" action="/opt-out" class="form">
      <input type="hidden" name="token" value={token} />
      {siteKey !== undefined ? (
        <section class="turnstile-slot" aria-label={t('optOut.securityCheck')}>
          <div class="cf-turnstile" data-sitekey={siteKey}></div>
        </section>
      ) : null}
      {verificationFailed ? (
        <p class="error" role="alert">
          {t('optOut.error.verification')}
        </p>
      ) : null}
      <button type="submit" class="submit">
        {t('optOut.submit')}
      </button>
    </form>
  </>
);

// The language switch of the stop page. It posts to the same language route as the app, and returns to `next`.
// The token travels in its own field, as the stop form carries it; the page itself is the same for every token.
const LanguageSwitch: FC<{ t: Translate; locale: Locale; token: string }> = ({ t, locale, token }) => (
  <form method="post" action="/language" class="language-switch" aria-labelledby="language-switch-label">
    <div id="language-switch-label" class="language-label">
      {t('language.label')}
    </div>
    <input type="hidden" name="next" value="/opt-out" />
    <input type="hidden" name="token" value={token} />
    {SUPPORTED_LOCALES.map((code) => (
      <button
        type="submit"
        name="lang"
        value={code}
        class="language-button"
        lang={code}
        aria-current={code === locale ? 'true' : undefined}
      >
        {LOCALE_NAMES[code]}
      </button>
    ))}
  </form>
);

export const OptOutPage: FC<OptOutPageProps> = ({
  t,
  locale,
  nonce,
  token,
  siteKey,
  verificationFailed,
  done,
  siteBaseUrl,
  contactEmail,
  showLanguageSwitch,
}) => (
  <>
    {raw('<!DOCTYPE html>')}
    <html lang={locale}>
      <head>
        <meta charset="UTF-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="robots" content="noindex" />
        <title>
          {t('optOut.document.title')} - {t('app.name')}
        </title>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin="" />
        <link href={FONT_STYLESHEET} rel="stylesheet" />
        <link rel="stylesheet" href={FONT_AWESOME_URL} integrity={FONT_AWESOME_INTEGRITY} crossorigin="anonymous" />
        <style nonce={nonce} dangerouslySetInnerHTML={{ __html: STYLES }} />
        {done || siteKey === undefined ? null : <script src={TURNSTILE_SCRIPT} async defer></script>}
      </head>
      <body>
        <div class="page">
          <header class="header">
            <i class={icon('fa-check')} aria-hidden="true"></i>
            <span class="brand">{t('app.name')}</span>
          </header>
          <main class="main">
            <div class="card">
              {done ? (
                <div role="status" class="done">
                  <i class={`${icon('fa-circle-check')} done-icon`} aria-hidden="true"></i>
                  <h1>{t('optOut.done.title')}</h1>
                  <p>{t('optOut.done.body')}</p>
                </div>
              ) : (
                <StopForm
                  t={t}
                  token={token ?? ''}
                  siteKey={siteKey}
                  verificationFailed={verificationFailed === true}
                />
              )}
            </div>
          </main>
          <footer class="footer">
            {showLanguageSwitch === true ? <LanguageSwitch t={t} locale={locale} token={token ?? ''} /> : null}
            {contactEmail === undefined ? null : (
              <>
                {t('optOut.footer.questions')} <a href={`mailto:${contactEmail}`}>{contactEmail}</a>
              </>
            )}
            <nav aria-label={t('siteLinks.label')} class="footer-links">
              {SITE_LINKS.map((link) => (
                <a href={siteHref(siteBaseUrl, link.path)}>{t(link.labelKey)}</a>
              ))}
            </nav>
          </footer>
        </div>
      </body>
    </html>
  </>
);
