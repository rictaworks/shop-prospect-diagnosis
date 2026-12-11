import { expect, test } from './support';

// The public stop page links to the static site too (issues #111 and #112). A token is not needed to see the footer.
const SITE = 'http://localhost:18790';

test('the stop page footer links to the site top, Terms, Privacy and Operator pages', async ({ page }) => {
  await page.goto('/opt-out');
  const nav = page.getByRole('navigation', { name: 'Site pages' });
  await expect(nav.getByRole('link', { name: 'Home' })).toHaveAttribute('href', `${SITE}/`);
  await expect(nav.getByRole('link', { name: 'Terms of Use' })).toHaveAttribute('href', `${SITE}/terms/`);
  await expect(nav.getByRole('link', { name: 'Privacy Policy' })).toHaveAttribute('href', `${SITE}/privacy/`);
  await expect(nav.getByRole('link', { name: 'Operator' })).toHaveAttribute('href', `${SITE}/operator/`);
});
