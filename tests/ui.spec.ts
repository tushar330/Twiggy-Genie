import { test, expect, type Page } from '@playwright/test'

async function signUp(page: Page) {
  const email = 'genie-' + crypto.randomUUID() + '@example.org'
  await page.goto('/')
  await page.getByRole('button', { name: 'Create an account' }).click()
  await page.getByLabel('Email address').fill(email)
  await page.locator('input[name=password]').fill('test-only-passphrase')
  await page.getByRole('button', { name: 'Continue' }).click()
  await page.getByLabel('Delivery address').fill('10 Test Lane')
  await page.getByLabel('Order limit').fill('5000')
  await page.getByRole('checkbox', { name: 'peanut' }).check()
  await page.getByRole('button', { name: 'Create account' }).click()
  await expect(page.getByLabel('Message Genie')).toBeVisible()
  return email
}

async function ask(page: Page, message: string) {
  await page.getByLabel('Message Genie').fill(message)
  await page.getByRole('button', { name: 'Send', exact: true }).click()
}

test('chat streams tool calls, edits a cart, waits for yes and tracks delivery', async ({ page }) => {
  await signUp(page)
  await expect(page.getByText('Avoid peanut')).toBeVisible()
  await ask(page, 'Order a masala dosa')
  await expect(page.getByRole('button', { name: 'Yes, place order' })).toBeVisible()
  await page.locator('.trace > summary').first().click()
  await expect(page.getByText(/preview_order/).first()).toBeVisible()
  await expect(page.locator('.trace')).not.toContainText('confirmation_id')
  await ask(page, 'make it two')
  await expect(page.locator('aside .qty')).toHaveText('2')
  expect((await (await page.request.get('/api/orders')).json()).orders).toHaveLength(0)
  await page.getByRole('button', { name: 'Yes, place order' }).click()
  await expect(page.getByText(/Order placed!/)).toBeVisible()
  await expect(page.locator('.tracking')).toContainText('Live')
  await page.getByRole('button', { name: 'Orders', exact: true }).click()
  await expect(page.locator('.order .status')).toHaveText('delivered', { timeout: 15000 })
  await page.keyboard.press('Escape')
  await expect(page.locator('aside')).toContainText('Your cart is empty')
})

test('mobile menu, confirmation challenge and session restoration', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  const email = await signUp(page)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)
  const dialog = page.getByRole('dialog')
  await page.getByRole('button', { name: 'Browse', exact: true }).click()
  await page.getByLabel('Search restaurants').fill('Chaat Hub 1')
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  await page
    .getByRole('button', { name: /Chaat Hub 1/ })
    .first()
    .click()
  const add = page.getByRole('button', { name: 'Add Mysore Masala Dosa', exact: true }).first()
  await add.click()
  await expect(page.getByText('Mysore Masala Dosa added to cart')).toBeVisible()
  await page.getByRole('button', { name: 'Close' }).click()
  await page.getByRole('button', { name: /Your cart/ }).click()
  for (let i = 2; i <= 6; i++) {
    await dialog.getByRole('button', { name: /Increase/ }).click()
    await expect(dialog.locator('.qty')).toHaveText(String(i))
  }
  await dialog.getByRole('button', { name: 'Review order' }).click()
  await dialog.getByRole('button', { name: /Continue/ }).click()
  await expect(dialog).toContainText('Confirm again')
  expect((await (await page.request.get('/api/orders')).json()).orders).toHaveLength(0)
  await dialog.getByRole('button', { name: /Confirm again/ }).click()
  await expect(dialog.locator('.order')).toHaveCount(1)
  await dialog.getByRole('button', { name: 'Cancel order' }).click()
  await dialog.getByRole('button', { name: 'Yes, cancel' }).click()
  await expect(dialog.locator('.status')).toHaveText('cancelled')
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Your profile' }).click()
  await dialog.getByRole('button', { name: 'Sign out' }).click()
  await page.getByLabel('Email address').fill(email)
  await page.locator('input[name=password]').fill('test-only-passphrase')
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByLabel('Message Genie')).toBeVisible()
  await page.reload({ waitUntil: 'domcontentloaded' })
  await expect(page.getByLabel('Message Genie')).toBeVisible()
})

test('ranked suggestions can be selected in chat and profile edits clear the cart', async ({ page }) => {
  await signUp(page)
  await ask(page, 'Suggest a meal under ₹350')
  const first = page.locator('.pick').first()
  await expect(first).toBeVisible()
  const dish = (await first.locator('strong').innerText()).slice(3)
  await first.getByRole('button', { name: /Add/ }).click()
  await expect(page.locator('aside')).toContainText(dish)
  await page.getByRole('button', { name: 'Your profile' }).click()
  await page.getByLabel('Order limit').fill('450')
  await page.getByRole('button', { name: 'Save preferences' }).click()
  await expect(page.locator('aside')).toContainText('₹450 limit')
  await expect(page.locator('aside')).toContainText('Your cart is empty')
})

test('unavailable microphone leaves typed ordering accessible', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'webkitSpeechRecognition', { value: undefined })
    Object.defineProperty(window, 'SpeechRecognition', { value: undefined })
  })
  await signUp(page)
  await expect(page.getByLabel('Dictate your order')).toHaveCount(0)
  await ask(page, 'make it two')
  await expect(page.locator('.reply')).toHaveText(/Which item/)
  await expect(page.locator('aside')).toContainText('Your cart is empty')
})
