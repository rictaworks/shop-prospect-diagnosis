import { expect, test } from './support';

// The public stop page links to the static site too (issue #126). A token is not needed to see the footer.
const SITE = 'http://localhost:18790/shop-prospect-diagnosis';

test('the stop page footer links only to the product page and the manual', async ({ page }) => {
  await page.goto('/opt-out');
  const nav = page.getByRole('navigation', { name: 'Site pages' });
  await expect(nav.getByRole('link')).toHaveCount(2);
  await expect(nav.getByRole('link', { name: 'Home' })).toHaveAttribute('href', `${SITE}/`);
  await expect(nav.getByRole('link', { name: 'Manual' })).toHaveAttribute('href', `${SITE}/manual/`);
  await expect(nav.getByRole('link', { name: 'Terms of Use' })).toHaveCount(0);
  await expect(nav.getByRole('link', { name: 'Privacy Policy' })).toHaveCount(0);
  await expect(nav.getByRole('link', { name: 'Operator' })).toHaveCount(0);
});
