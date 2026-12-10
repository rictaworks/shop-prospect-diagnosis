// F7 JSON endpoint: classifies one pasted store reply with the rep's Jev key (BYOK).
// Request body: { "apiKey": string, "replyText": string }. The key and the reply text are used for
// this call only. Neither is stored, logged or echoed. The response holds only the fields that
// requirements 7 allows to be kept, plus the branch action.
import { Hono } from 'hono';
import rawRules from '../../../config/rules.json';
import { loadRules } from '../../core/config';
import type { AiFailureKind } from '../../core/ports';
import { decideReplyAction } from '../../core/reply-policy';
import { JEV_MODEL, JevReplyClassifier } from '../adapters/jev';
import type { AppEnvironment } from '../env';
import { formatJst } from '../logger';

const rules = loadRules(rawRules);

const FAILURE_STATUS: Readonly<Record<AiFailureKind, 400 | 401 | 429 | 502>> = {
  key_missing: 400,
  unsupported_model: 400,
  auth_failed: 401,
  quota_exceeded: 429,
  provider_error: 502,
};

export const aiClassifyRoute = new Hono<AppEnvironment>();

aiClassifyRoute.post('/classify-reply', async (c) => {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ ok: false, error: 'invalid_request' }, 400);
  }
  const apiKey = typeof body === 'object' && body !== null ? (body as Record<string, unknown>).apiKey : undefined;
  const replyText = typeof body === 'object' && body !== null ? (body as Record<string, unknown>).replyText : undefined;
  if (typeof apiKey !== 'string' || typeof replyText !== 'string' || replyText.trim() === '') {
    return c.json({ ok: false, error: 'invalid_request' }, 400);
  }

  const classifier = new JevReplyClassifier({ fetch, timeoutMs: rules.ai.jevTimeoutMs });
  const result = await classifier.classify(replyText, { provider: 'jev', modelName: JEV_MODEL, apiKey });

  if (!result.ok) {
    c.get('log').warn('ai.classify_reply.failed', { failure: result.failure });
    return c.json({ ok: false, failure: result.failure }, FAILURE_STATUS[result.failure]);
  }

  const action = decideReplyAction(result.value, rules.reply);
  c.get('log').info('ai.classify_reply.ok', { action });
  return c.json({
    ok: true,
    classification: {
      intent: result.value.intent,
      confidence: result.value.confidence,
      stopProbability: result.value.stopProbability,
      model: result.value.model,
      classifiedAt: formatJst(new Date()),
      humanConfirmed: false,
    },
    action,
  });
});
