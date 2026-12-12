import { createEligibleLead, expect, expectNoSidewaysScroll, runId, test } from './support';

// Phone width (issue #132), as the Rep: the lead page the Rep works on has inputs the Owner's view does not.
test.use({ viewport: { width: 390, height: 844 } });

test.describe('390px screen (Rep)', () => {
  test('the lead detail with its observation form and draft editor does not scroll sideways', async ({
    page,
    global,
  }) => {
    const id = runId();
    await createEligibleLead(page, `Narrow ${id}`, `narrow${id}.example.jp`);
    await page.getByRole('button', { name: 'Write by hand' }).click();
    await expect(page.locator('#draft-text')).toBeVisible();
    await expectNoSidewaysScroll(page);
  });
});
