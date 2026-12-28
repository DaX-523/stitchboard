import { Builder } from '@/components/builder';
import { isPublic, serverKeys } from '@/lib/site';

/** Built once and served from Vercel's edge, so opening the page starts no server. The settings are read at build time. */
export default function Page() {
  return <Builder serverKeys={serverKeys()} demoSite={isPublic()} />;
}
