import { defineConfig, globalIgnores } from 'eslint/config';
import nextVitals from 'eslint-config-next/core-web-vitals';
import nextTs from 'eslint-config-next/typescript';

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  globalIgnores([
    '.next/**',
    'out/**',
    'build/**',
    'coverage/**',
    'playwright-report/**',
    'test-results/**',
    'next-env.d.ts',
  ]),
  {
    // 硬门禁：这两条曾经被降级成 "warn" 只为让 CI 变绿（技术债洗白术）。
    // 现在显式钉回 error，不允许再被默认值悄悄放宽：
    //   - no-explicit-any 上游默认就是 error，这里写明是防止有人再改回去；
    //   - no-img-element 上游默认只有 "warn"，必须显式提成 error，否则 <img>
    //     债务会继续无声堆积。
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      '@next/next/no-img-element': 'error',
    },
  },
  {
    // Test files legitimately use non-null assertions and loose typing when
    // constructing fixtures; keep the rules sharp for src, relax them here.
    files: ['**/*.spec.ts', 'e2e/**/*.ts'],
    rules: {
      '@typescript-eslint/no-non-null-assertion': 'off',
    },
  },
]);

export default eslintConfig;
