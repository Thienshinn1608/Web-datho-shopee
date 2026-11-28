import {defineConfig,globalIgnores} from 'eslint/config';
import nextVitals from 'eslint-config-next/core-web-vitals';

export default defineConfig([
  ...nextVitals,
  globalIgnores(['.next/**','out/**','build/**','next-env.d.ts','docs/qa/**','img_check/**','data/**','.qa-private/**','.postgres-backup-test-*/**']),
]);
