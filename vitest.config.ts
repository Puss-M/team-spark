import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

/**
 * 单元测试配置（单一环境，不做 browser/node 双 project —— 现在没有这个必要）。
 *
 * 覆盖范围只统计 domain + lib：UI 组件由 e2e 兜底，给它们算覆盖率只会
 * 制造"为了数字而写测试"的假象。
 */
export default defineConfig({
  resolve: {
    alias: {
      // 与 tsconfig 的 paths 保持一致：`@/x` -> `./src/x`
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  test: {
    environment: 'node',
    include: [
      'src/**/*.spec.ts',
      // 兼容 __tests__ 目录里用 .test.ts 命名的用例；其他 agent 正在并行补充
      'src/**/*.test.ts',
    ],
    exclude: ['.next/**', 'node_modules/**', 'e2e/**'],
    // 覆盖率门禁是"不许倒退"的底线：只往上调，绝不为了过 CI 往下调。
    //
    // 实测（补完 mappers 与 rateLimit 之后）：
    //   整体 lines 49 / branches 84 / functions 79
    //   mappers.ts 100%（补测前 6%）
    //
    // 分母里有三块**刻意 exclude 或天然低覆盖、且不该靠单测硬凑**的代码：
    //   - src/lib/supabase/**：PostgREST/SSR 适配层，真值只能靠真实项目集成测试，
    //     单测它等于测 mock 自己（见下 exclude）
    //   - src/lib/services/**：组合根，只做装配，没有值得测的分支
    //   - src/lib/ai 的模型加载分支：无网络不可达
    //
    // 地板跟着实测往上抬，用来拦"有人删了测试"这类回归；
    // 目标仍是 lines 70，随 supabase 集成测试补齐后继续上调。
    coverage: {
      provider: 'v8',
      reporter: ['text', 'lcov', 'json-summary'],
      include: ['src/domain/**/*.ts', 'src/lib/**/*.ts'],
      exclude: [
        '**/*.spec.ts',
        '**/*.test.ts',
        '**/__tests__/**',
        // 由 supabase CLI 生成的类型文件，没有可执行逻辑
        'src/lib/supabase/database.types.ts',
        // 真实值只能靠集成测试证明；单测它只会给"测了 mock"的假绿灯
        'src/lib/supabase/**',
        // 组合根：只有装配，没有分支值得测
        'src/lib/services/**',
      ],
      thresholds: {
        lines: 46,
        functions: 76,
        branches: 82,
        statements: 46,
      },
    },
  },
});
