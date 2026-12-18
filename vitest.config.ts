import { configDefaults, defineConfig } from 'vitest/config';

// market-plaice/ is a separate app with its own dependencies and test run (see its README).
export default defineConfig({
  test: { exclude: [...configDefaults.exclude, 'market-plaice/**'] },
});
