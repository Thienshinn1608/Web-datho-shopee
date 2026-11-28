import type { NextConfig } from 'next';
import { fileURLToPath } from 'node:url';
const nextConfig: NextConfig = {
  devIndicators: false,
  distDir: process.env.NEXT_BUILD_DIR || '.next',
  outputFileTracingIncludes: { '/*': ['./lib/storage/postgres-migrations/*.sql'] },
  outputFileTracingExcludes: { '/*': ['./.env*', './.qa-private/**/*', './data/**/*', './docs/qa/**/*', './img_check/**/*', './.git/**/*'] },
  turbopack: { root: fileURLToPath(new URL('.', import.meta.url)) },
  experimental: { cpus: 1 },
  async headers() {
    const headers = [
      { key: 'X-Content-Type-Options', value: 'nosniff' },
      { key: 'X-Frame-Options', value: 'DENY' },
      { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
      { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
    ];
    if (process.env.NODE_ENV === 'production') headers.push({ key: 'Strict-Transport-Security', value: 'max-age=31536000' });
    return [{ source: '/:path*', headers }];
  },
};
export default nextConfig;
