import { describe, expect, it, vi } from 'vitest';
import { JEV_MODEL, JevReplyClassifier } from '../../../src/app/adapters/jev';
import type { ByokCredential } from '../../../src/core/ports';

const KEY = 'jev-test-key-0123456789';
const REPLY = 'Thanks. Please stop contacting us from now on.';
const TIMEOUT_MS = 5000;

const credential: ByokCredential = { provider: 'jev', modelName: 'jev-1.13.0', apiKey: KEY };

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function successBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    model: 'jev-1.13.0',
    answers: {
      intent: {
        type: 'choice',
        choice: 'stop',
        confidence: 0.91,
        probabilities: { stop: 0.91, other: 0.09 },
      },
      stop_request: { type: 'noul', noul: 0.84 },
    },
    usage: { input_tokens: 120, output_tokens: 3 },
    ...overrides,
  };
}

function answerOf(body: Record<string, unknown>, name: string): Record<string, unknown> {
  const found = (body.answers as Record<string, Record<string, unknown>>)[name];
  if (found === undefined) throw new Error(`missing answer ${name}`);
  return found;
}

function makeClassifier(fetchImpl: (input: string, init: RequestInit) => Promise<Response>) {
  const fetchMock = vi.fn(fetchImpl);
  const classifier = new JevReplyClassifier({
    fetch: fetchMock as unknown as typeof fetch,
    timeoutMs: TIMEOUT_MS,
  });
  return { classifier, fetchMock };
}

describe('JevReplyClassifier request', () => {
  it('pins the model to jev-1.13.0', () => {
    expect(JEV_MODEL).toBe('jev-1.13.0');
  });

  it('POSTs to the System One endpoint with a Bearer key and JSON body', async () => {
    const { classifier, fetchMock } = makeClassifier(async () => jsonResponse(successBody()));
    await classifier.classify(REPLY, credential);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.typesafe.ai/v1/systemone');
    expect(init.method).toBe('POST');
    const headers = new Headers(init.headers);
    expect(headers.get('authorization')).toBe(`Bearer ${KEY}`);
    expect(headers.get('content-type')).toBe('application/json');
  });

  it('sends the reply as state and asks Choice and Noul in one call with the 7 intent labels', async () => {
    const { classifier, fetchMock } = makeClassifier(async () => jsonResponse(successBody()));
    await classifier.classify(REPLY, credential);

    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    const body = JSON.parse(String(init.body)) as {
      model: string;
      state: string;
      questions: Record<string, { type: string; criteria?: Record<string, string> }>;
    };
    expect(body.model).toBe('jev-1.13.0');
    expect(body.state).toBe(REPLY);
    expect(Object.keys(body.questions).sort()).toEqual(['intent', 'stop_request']);
    expect(body.questions.intent?.type).toBe('choice');
    expect(Object.keys(body.questions.intent?.criteria ?? {}).sort()).toEqual(
      ['auto_reply', 'considering', 'decline', 'interested', 'other', 'question', 'stop'].sort(),
    );
    expect(body.questions.stop_request?.type).toBe('noul');
  });

  it('does not place the key in the request body', async () => {
    const { classifier, fetchMock } = makeClassifier(async () => jsonResponse(successBody()));
    await classifier.classify(REPLY, credential);
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(String(init.body)).not.toContain(KEY);
  });
});

describe('JevReplyClassifier success mapping', () => {
  it('returns intent, confidence, stop probability and the response model', async () => {
    const { classifier } = makeClassifier(async () => jsonResponse(successBody()));
    const result = await classifier.classify(REPLY, credential);
    expect(result).toEqual({
      ok: true,
      value: { intent: 'stop', confidence: 0.91, stopProbability: 0.84, model: 'jev-1.13.0' },
    });
  });

  it('does not return the reply text, the key, or any pricing field', async () => {
    const { classifier } = makeClassifier(async () => jsonResponse(successBody()));
    const result = await classifier.classify(REPLY, credential);
    const text = JSON.stringify(result);
    expect(text).not.toContain(REPLY);
    expect(text).not.toContain(KEY);
    expect(text).not.toMatch(/price|cost|usage|\$|tok/i);
  });
});

describe('JevReplyClassifier explicit failures (no fallback, no silent switch)', () => {
  it('returns key_missing without calling the network when the key is empty', async () => {
    const { classifier, fetchMock } = makeClassifier(async () => jsonResponse(successBody()));
    const result = await classifier.classify(REPLY, { ...credential, apiKey: '   ' });
    expect(result).toEqual({ ok: false, failure: 'key_missing' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('returns unsupported_model for any model name other than jev-1.13.0, without calling the network', async () => {
    const { classifier, fetchMock } = makeClassifier(async () => jsonResponse(successBody()));
    const result = await classifier.classify(REPLY, { ...credential, modelName: 'jev-latest' });
    expect(result).toEqual({ ok: false, failure: 'unsupported_model' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('returns auth_failed on HTTP 401', async () => {
    const { classifier } = makeClassifier(async () => jsonResponse({ error: 'bad key' }, 401));
    expect(await classifier.classify(REPLY, credential)).toEqual({ ok: false, failure: 'auth_failed' });
  });

  it('returns quota_exceeded on HTTP 429', async () => {
    const { classifier } = makeClassifier(async () => jsonResponse({ error: 'limit' }, 429));
    expect(await classifier.classify(REPLY, credential)).toEqual({ ok: false, failure: 'quota_exceeded' });
  });

  it.each([400, 413, 415, 422, 500, 529])('returns provider_error on HTTP %i', async (status) => {
    const { classifier } = makeClassifier(async () => jsonResponse({ error: 'x' }, status));
    expect(await classifier.classify(REPLY, credential)).toEqual({ ok: false, failure: 'provider_error' });
  });

  it('returns provider_error when the network call throws', async () => {
    const { classifier } = makeClassifier(async () => {
      throw new TypeError('socket reset');
    });
    expect(await classifier.classify(REPLY, credential)).toEqual({ ok: false, failure: 'provider_error' });
  });

  it('returns provider_error when the request times out', async () => {
    const short = new JevReplyClassifier({
      fetch: ((_url: string, init: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init.signal?.addEventListener('abort', () => reject(new DOMException('timeout', 'TimeoutError')));
        })) as unknown as typeof fetch,
      timeoutMs: 1,
    });
    expect(await short.classify(REPLY, credential)).toEqual({ ok: false, failure: 'provider_error' });
  });

  it('returns provider_error when the body is not JSON', async () => {
    const { classifier } = makeClassifier(async () => new Response('<html>oops</html>', { status: 200 }));
    expect(await classifier.classify(REPLY, credential)).toEqual({ ok: false, failure: 'provider_error' });
  });

  it('returns unsupported_model when the response names a different model', async () => {
    const { classifier } = makeClassifier(async () =>
      jsonResponse(successBody({ model: 'jev-latest' })),
    );
    expect(await classifier.classify(REPLY, credential)).toEqual({ ok: false, failure: 'unsupported_model' });
  });

  it('returns provider_error when an answer is missing', async () => {
    const body = successBody();
    delete (body.answers as Record<string, unknown>).stop_request;
    const { classifier } = makeClassifier(async () => jsonResponse(body));
    expect(await classifier.classify(REPLY, credential)).toEqual({ ok: false, failure: 'provider_error' });
  });

  it('returns provider_error when the choice is not one of the 7 labels', async () => {
    const body = successBody();
    answerOf(body, 'intent').choice = 'angry';
    const { classifier } = makeClassifier(async () => jsonResponse(body));
    expect(await classifier.classify(REPLY, credential)).toEqual({ ok: false, failure: 'provider_error' });
  });

  it.each([
    ['confidence above 1', { confidence: 1.2 }],
    ['confidence not a number', { confidence: '0.9' }],
  ])('returns provider_error when %s', async (_label, patch) => {
    const body = successBody();
    Object.assign(answerOf(body, 'intent'), patch);
    const { classifier } = makeClassifier(async () => jsonResponse(body));
    expect(await classifier.classify(REPLY, credential)).toEqual({ ok: false, failure: 'provider_error' });
  });

  it('returns provider_error when the noul probability is outside 0 to 1', async () => {
    const body = successBody();
    answerOf(body, 'stop_request').noul = -0.1;
    const { classifier } = makeClassifier(async () => jsonResponse(body));
    expect(await classifier.classify(REPLY, credential)).toEqual({ ok: false, failure: 'provider_error' });
  });

  it('never includes the key or the reply text in a failure value', async () => {
    const { classifier } = makeClassifier(async () => jsonResponse({ error: `echo ${KEY} ${REPLY}` }, 500));
    const result = await classifier.classify(REPLY, credential);
    const text = JSON.stringify(result);
    expect(text).not.toContain(KEY);
    expect(text).not.toContain(REPLY);
  });
});
