// The accepted Gemini model-name language, defined once as a regex literal and never read from config or the DOM.
// The browser script (src/app/static/byok-client.ts) interpolates this same constant into its string, so there is one
// definition. The pattern has no flags, so .test() is stateless and the constant is safe to share.
export const GEMINI_MODEL_NAME_PATTERN = /^gemini-[a-z0-9][a-z0-9.-]{0,59}$/;
