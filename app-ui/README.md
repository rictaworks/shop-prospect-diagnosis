# app-ui

UI mock for the MVP screens in requirements.md 11.5. Design reference only: implementation reproduces these screens in `src/app/views/` with Hono JSX.

- Live canvas (Claude Design): https://claude.ai/artifact/LiwQf4Rh8tEmxvUz8oztXR
- Files here are the canvas source (`*.dc.html`, `canvas.json`), copied on 2026-12-10 (JST).

## Screens

| Screen | File | requirements.md |
|---|---|---|
| Dashboard | `Main.dc.html` | 11.5 Dashboard |
| Leads | `Leads.dc.html` | 11.5 Leads |
| Lead detail | `LeadDetail.dc.html` | 11.5 Lead detail, 4, 5, 7, 8 |
| Weekly report | `WeeklyReport.dc.html` | 11.5 Weekly report, 9 |
| Settings (owner and personal) | `Settings.dc.html` | 11.5 Settings, 11.3 |
| Opt-out (public) | `OptOut.dc.html` | 11.5 Opt-out, 10 |
| Product page at rictaworks.jp/shop-prospect-diagnosis/ (reference for `site/index.html`; sub pages `manual/` and `ai/`; four screenshot slots for real screenshots taken locally with sample data) | `LandingPage.dc.html` | 11.5 Static site (top page) |

## Design system

`veliora-sales` from the rictaworks design catalog, chosen by Jev (`jev-1.13.0`, Choice) as the catalog requires. The request and result are recorded in `design-selection.json`.

| Token | Value |
|---|---|
| Navy (sidebar, primary text) | `#0a1628`, `#0d1f3c`, `#122245` |
| Light background | `#f5f7fa`, cards `#ffffff`, border `#dde3ec` |
| Accent (primary buttons, active marker, title underline 50x3px) | `#f47c20` with navy text (orange text on white fails contrast) |
| Secondary text | `#4a5b78` on light, `#c8d4e8` / `#7a90b0` on navy |
| Display / numbers | Barlow 800 |
| Body | Noto Sans JP |
| Radius | buttons 6px, cards 12px, inner boxes 10px |
| Icons | Font Awesome solid in implementation (the mock uses inline SVG) |

## Notes

- Store names, counts and dates are sample data for layout only.
- UI copy in the mock is a placeholder. Final copy is written by Gemini and fact-checked by GPT, then stored in `src/app/i18n/en.json`.
- The sample outreach message is Japanese because it is sent to stores in Japan; the app UI is English only.
