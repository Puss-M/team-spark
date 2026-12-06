import { expect, test } from '@playwright/test';

/**
 * Smoke test: does the shell boot, are the landmarks present, is the console
 * clean?
 *
 * Design rules:
 *  - locate by role and user-visible text, never CSS classes, so a redesign
 *    does not silently invalidate the test
 *  - no database required: with no backend the feed shows its empty state,
 *    which is itself a user-visible intent worth asserting
 *  - only uncaught exceptions and *app* console errors are strict; network
 *    noise from the placeholder Supabase host is environment, not a defect
 */

// Only *transport* noise from the absent backend is tolerated. A bare
// `/supabase/i` filter used to be here, and it matched every message mentioning
// the word — including real application errors that happened to name the
// client. These patterns are narrow on purpose: they describe failed network
// requests, not code that threw.
const ENV_NOISE = [
  /placeholder\.supabase\.co/i,
  /ERR_NAME_NOT_RESOLVED/i,
  /net::ERR_/i,
  /Failed to fetch/i,
  /Failed to load resource/i,
  /WebSocket connection to .* failed/i,
  /fetch failed/i,
];

test.describe('home page smoke', () => {
  test('renders the shell with no uncaught errors', async ({ page }) => {
    const pageErrors: string[] = [];
    const consoleErrors: string[] = [];

    page.on('pageerror', (err) => pageErrors.push(err.message));
    page.on('console', (msg) => {
      if (msg.type() !== 'error') return;
      const text = msg.text();
      if (ENV_NOISE.some((re) => re.test(text))) return;
      consoleErrors.push(text);
    });

    const response = await page.goto('/');
    expect(response?.status(), 'home should return a success status').toBeLessThan(400);

    await expect(page).toHaveTitle(/Team Spark/i);

    // Landmarks: brand, browse nav, feed, compose.
    await expect(page.getByRole('heading', { name: /Team Spark/i })).toBeVisible();
    await expect(page.getByRole('navigation', { name: '浏览' })).toBeVisible();
    await expect(page.getByRole('heading', { name: '灵感流' })).toBeVisible();
    await expect(page.getByRole('heading', { name: '记录灵感' })).toBeVisible();

    // The compose form is present and submittable in principle.
    await expect(page.getByLabel('标题', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: '发布' })).toBeVisible();

    expect(pageErrors, `uncaught page errors:\n${pageErrors.join('\n')}`).toEqual([]);
    expect(consoleErrors, `console.error output:\n${consoleErrors.join('\n')}`).toEqual([]);
  });

  test('search box accepts input and sort toggles are reachable', async ({ page }) => {
    await page.goto('/');

    const search = page.getByRole('searchbox', { name: '搜索灵感' });
    await expect(search).toBeVisible();
    await search.fill('语义匹配');
    await expect(search).toHaveValue('语义匹配');

    // Sort control is a real toggle group, not decorative text.
    const latest = page.getByRole('button', { name: '最新' });
    await expect(latest).toHaveAttribute('aria-pressed', 'true');
  });

  test('anonymous visitor is told they post publicly', async ({ page }) => {
    await page.goto('/');
    // Guest badge in the compose box.
    await expect(page.getByText('以访客身份发布')).toBeVisible();
    // The private radio is disabled for guests.
    await expect(page.getByRole('radio', { name: '私密' })).toBeDisabled();
  });
});

test.describe('login page', () => {
  test('renders the magic-link form', async ({ page }) => {
    const response = await page.goto('/login');
    expect(response?.status()).toBeLessThan(400);

    await expect(page.getByRole('heading', { name: /登录 Team Spark/ })).toBeVisible();
    await expect(page.getByLabel('邮箱地址')).toBeVisible();
    await expect(page.getByRole('button', { name: '发送登录链接' })).toBeVisible();
    // Empty email keeps the button disabled — no accidental empty submits.
    await expect(page.getByRole('button', { name: '发送登录链接' })).toBeDisabled();
  });
});

test.describe('flows that need a database', () => {
  // TODO(db): switch these on once a real Supabase / local docker DB is wired
  // into the E2E job. They are skipped, never red. RLS correctness itself is
  // already proven in the CI `db` job by supabase/tests/rls.test.sql.
  test.skip('publishing an idea puts it at the top of the feed (needs DB)', async ({ page }) => {
    await page.goto('/');
    await page.getByLabel('标题', { exact: true }).fill('E2E idea');
    await page.getByLabel('内容').fill('An end-to-end idea body for the smoke run.');
    await page.getByRole('button', { name: '发布' }).click();
    await expect(page.getByRole('heading', { name: 'E2E idea' })).toBeVisible();
  });

  // TODO(db): needs two authenticated sessions; see rls.test.sql §1.
  test.skip('private idea is invisible to another user (needs DB)', async () => {
    // Cross-checked at the SQL level in supabase/tests/rls.test.sql §1.
  });
});
