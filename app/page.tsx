import { Builder } from '@/components/builder';
import { isPublic, serverKeys } from '@/lib/site';

export const dynamic = 'force-dynamic';

export default function Page() {
  return <Builder serverKeys={serverKeys()} demoSite={isPublic()} />;
}
