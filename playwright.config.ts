import { defineConfig, devices } from '@playwright/test';

/**
 * E2E 配置（黑盒，只验证用户可见行为）。
 *
 * 注意：本项目 E2E 需要**真实的 Supabase 或本地 docker 数据库**才能完整体验，
 * 但 `e2e/smoke.spec.ts` 被刻意设计成不依赖数据库 —— 它只验证首页能渲染、
 * 主 landmark 存在、没有未捕获的 console error。需要 DB 的用例在 spec 里显式
 * `test.skip` 并有 TODO 标记，绝不留下红灯。
 *
 * `EMBEDDER=stub` 让服务端永远走桩实现，避免 CI 里下载 90MB 的 transformer 模型。
 */
export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  // CI 上重试 2 次以吸收基础设施抖动；本地一次失败就是失败。
  retries: process.env.CI ? 2 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : [['list']],
  use: {
    baseURL: 'http://127.0.0.1:3000',
    trace: 'on-first-retry',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
  // 跑生产构建而不是 dev server：E2E 要验证的是真正会上线的那份产物。
  webServer: {
    command: 'npm run start',
    url: 'http://127.0.0.1:3000',
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
    env: {
      EMBEDDER: 'stub',
      // The app must boot without a live backend so the smoke test can assert
      // the shell renders. Real data flows are covered by the repository
      // contract tests, which need a database and are run separately.
      NEXT_PUBLIC_SUPABASE_URL:
        process.env.NEXT_PUBLIC_SUPABASE_URL ?? 'https://placeholder.supabase.co',
      NEXT_PUBLIC_SUPABASE_ANON_KEY:
        process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? 'placeholder-anon-key',
    },
  },
});
