import type { NextConfig } from 'next';

const config: NextConfig = {
  serverExternalPackages: ['@mastra/core', '@mastra/libsql', '@libsql/client', 'libsql', 'undici'],
  poweredByHeader: false,
};
export default config;
