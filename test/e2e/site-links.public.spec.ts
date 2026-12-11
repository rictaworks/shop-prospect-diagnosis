import { expect, test } from './support';

// The public stop page links to the static site too (issue #111). A token is not needed to see the footer.
test('the stop page footer links to the static site top', async ({ page }) => {
  await page.goto('/opt-out');
  const link = page.getByRole('navigation', { name: 'About this service' }).getByRole('link', { name: 'About' });
  await expect(link).toHaveAttribute('href', 'http://localhost:18790/');
});
