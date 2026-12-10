import { expect, readServerLog, SENTINEL, SERVER_LOGS, test } from './support';

// Runs last (project dependency). The wrangler output of the three servers is scanned for anything that must
// never reach a log: key values, pasted reply text, stop-page tokens, and the structured-log contract.
for (const name of SERVER_LOGS) {
  test(`the ${name} server log has no key values, reply text or stop tokens`, async () => {
    const log = readServerLog(name);
    expect(log.length, 'the server log was captured').toBeGreaterThan(0);
    for (const secret of Object.values(SENTINEL)) {
      expect(log.includes(secret), `a fake secret or reply text appears in the ${name} log`).toBe(false);
    }
    expect(log).not.toMatch(/AIza[0-9A-Za-z_-]{20,}/);
    // The stop page URL carries a secret token: the request logger must redact it.
    expect(log).not.toMatch(/opt-out\?token=[A-Za-z0-9_-]{16,}/);
  });
}

test('the app logs are structured, carry a request ID, and the draft failure names only a reason', async () => {
  const log = readServerLog('rep');
  const lines = log.split('\n').filter((line) => line.startsWith('{"'));
  expect(lines.length).toBeGreaterThan(0);
  for (const line of lines) {
    const entry = JSON.parse(line) as Record<string, unknown>;
    expect(typeof entry['requestId']).toBe('string');
    expect(typeof entry['ts']).toBe('string');
  }
  const failure = lines.map((line) => JSON.parse(line) as Record<string, unknown>).find((e) => e['event'] === 'draft.generation_failed');
  if (failure !== undefined) expect(Object.keys(failure).sort()).toEqual(['event', 'level', 'reason', 'requestId', 'ts']);
});
