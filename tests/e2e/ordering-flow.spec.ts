import { expect, test } from '@playwright/test';

test.describe('Twiggy Genie Browser Flow', () => {
  test('supports signup, login, cart editing, budget guardrail, preview, explicit confirmation, placement & live SSE tracking', async ({
    page,
  }) => {
    const uniqueEmail = `e2e-${Date.now()}@twiggy.test`;

    // 1. Open app & create new account (default budget ₹600)
    await page.goto('/');
    await page.getByRole('button', { name: 'Create Account' }).click();
    await page.getByPlaceholder('Aarav Sharma').fill('E2E Tester');
    await page.getByPlaceholder('you@example.com').fill(uniqueEmail);
    await page.getByPlaceholder('Minimum 8 characters').fill('SecurePass123!');
    await page.getByRole('button', { name: 'Create Account' }).last().click();

    await expect(page.getByText('Live Cart')).toBeVisible();
    await expect(page.getByText('VEG · Bengaluru')).toBeVisible();

    // 2. Sign out and test login with newly created credentials
    await page.getByRole('button', { name: 'Sign Out' }).click();
    await expect(page.getByRole('button', { name: 'Sign In' }).first()).toBeVisible();
    await page.getByPlaceholder('you@example.com').fill(uniqueEmail);
    await page.getByPlaceholder('Minimum 8 characters').fill('SecurePass123!');
    await page.locator('form button[type="submit"]').click();

    await expect(page.getByText('Live Cart')).toBeVisible();

    // 2b. Edit Profile modal (delivery address & allergens) and verify persistence across reload
    await page.getByTitle('Edit dietary & budget profile').click();
    await page.getByPlaceholder('e.g. 42 Indiranagar 100ft Rd, Bengaluru').fill('42 Indiranagar 100ft Rd, Bengaluru');
    await page.getByRole('button', { name: 'dairy', exact: true }).click();
    await page.getByRole('button', { name: 'Save Changes' }).click();
    await expect(page.getByText(/No peanut, dairy|No dairy, peanut/)).toBeVisible();
    await page.reload();
    await page.getByTitle('Edit dietary & budget profile').click();
    await expect(page.getByPlaceholder('e.g. 42 Indiranagar 100ft Rd, Bengaluru')).toHaveValue('42 Indiranagar 100ft Rd, Bengaluru');
    await page.getByRole('button', { name: 'Cancel' }).click();

    // 3. Add eligible dish D0001 via authenticated BFF proxy inside browser session
    const addRes = await page.evaluate(async () => {
      const r = await fetch('/api/proxy/cart/items', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'add', dish_id: 'D0001', quantity: 1 }),
      });
      return r.status;
    });
    expect(addRes).toBe(200);

    await page.reload();
    await expect(page.getByText('Mysore Masala Dosa')).toBeVisible();

    // 4. Increase cart quantity to 2 (₹725 > ₹600 budget) and verify budget guardrail blocks preview
    await page.getByRole('button', { name: 'Increase Mysore Masala Dosa' }).click();
    await expect(page.getByText('₹343 × 2 = ₹686')).toBeVisible();
    await page.getByRole('button', { name: 'Preview Order & Checkout' }).click();
    await expect(page.getByText(/exceeds the applicable budget of ₹600/)).toBeVisible();

    // 5. Decrease cart quantity back to 1 (₹395 <= ₹600) -> preview -> explicit confirmation
    await page.getByRole('button', { name: 'Decrease Mysore Masala Dosa' }).click();
    await expect(page.getByText('₹343 × 1 = ₹343')).toBeVisible();
    await page.getByRole('button', { name: 'Preview Order & Checkout' }).click();
    await expect(page.getByText(/Order Preview Ready/)).toBeVisible();
    await page.getByRole('button', { name: 'Confirm & Place Order' }).click();

    // 6. Verify live order tracker displays PLACED and transitions to ACCEPTED via SSE
    await expect(page.getByText('Live Order Tracker')).toBeVisible();
    await expect(page.getByText(/TWG-/)).toBeVisible();
    await expect(page.getByText('ACCEPTED', { exact: true }).first()).toBeVisible({
      timeout: 15_000,
    });
  });
});
