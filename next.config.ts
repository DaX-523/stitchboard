import type { NextConfig } from 'next';

/** Visitors paste model keys into this page, so it may load and send nothing outside its own address, and no other site may frame it. */
const csp = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

const config: NextConfig = {
  serverExternalPackages: ['@mastra/core', '@mastra/libsql', '@libsql/client', 'libsql', 'undici'],
  poweredByHeader: false,
  // The dev server needs eval for fast refresh, so these are for the built app only.
  headers: async () =>
    process.env.NODE_ENV === 'production'
      ? [{
          source: '/:path*',
          headers: [
            { key: 'Content-Security-Policy', value: csp },
            { key: 'X-Content-Type-Options', value: 'nosniff' },
            { key: 'Referrer-Policy', value: 'no-referrer' },
          ],
        }]
      : [],
};
export default config;
