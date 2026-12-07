/*
 * Copyright (C) Airfordable, Inc. - All Rights Reserved.
 * Unauthorized copying of this file via any medium is strictly prohibited.
 * Proprietary and confidential.
 */

import { configDefaults, defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    coverage: {
      enabled: true,
      provider: 'v8',
    },
    exclude: [...configDefaults.exclude, 'dist/**'],
    include: ['**/__tests__/**/*.{int,unit}.{js,ts,jsx,tsx}'],
    typecheck: {
      enabled: true,
      exclude: [...configDefaults.exclude, 'dist/**'],
      include: ['**/__tests__/**/*.types.{js,ts,jsx,tsx}'],
    },
  },
});
