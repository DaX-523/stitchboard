import { Builder } from '@/components/builder';

export const dynamic = 'force-dynamic';

export default function Page() {
  return <Builder serverKeys={process.env.ALLOW_SERVER_KEYS === '1'} />;
}
