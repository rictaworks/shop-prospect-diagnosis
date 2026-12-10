import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { REP_A, createFixture, detailPath, getAs, type Fixture } from './lead-flow-harness';

// Issue 24 (DEBUG 2): the lower half (reply, history, meeting) is rendered exactly once, after the draft panel.

let fx: Fixture;
beforeEach(() => {
  fx = createFixture();
});
afterEach(() => {
  fx.db.close();
});

const SECTION_IDS = ['reply-heading', 'history-heading', 'meeting-heading', 'reply-text', 'reply-classify'];

function occurrences(html: string, needle: string): number {
  return html.split(needle).length - 1;
}

describe('lead detail page', () => {
  it('renders every lower-half section and form field once', async () => {
    const leadId = fx.seedLead({ state: 'Contacted', nextDueOn: null });
    const html = await (await getAs(fx, detailPath(leadId), REP_A)).text();
    for (const id of SECTION_IDS) expect(occurrences(html, `id="${id}"`), id).toBe(1);
  });

  it('places the lower half after the message draft panel', async () => {
    const leadId = fx.seedLead({ state: 'Contacted', nextDueOn: null });
    const html = await (await getAs(fx, detailPath(leadId), REP_A)).text();
    const draftAt = html.indexOf('id="draft-heading"');
    expect(draftAt).toBeGreaterThan(-1);
    expect(html.indexOf('id="reply-heading"')).toBeGreaterThan(draftAt);
  });
});
