// The accepted Gemini model-name language, defined once in server code as a regex literal.
// It is not read from config or the DOM. The browser script (src/app/static/byok-client.ts) carries the same literal
// inside its string; test/app/byok/gemini-model-name.test.ts asserts that both sources are equal.
// The pattern has no flags, so .test() is stateless and the constant is safe to share.
export const GEMINI_MODEL_NAME_PATTERN = /^gemini-[a-z0-9][a-z0-9.-]{0,59}$/;
