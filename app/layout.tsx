import type { Metadata, Viewport } from 'next';
import '@fontsource-variable/bricolage-grotesque';
import '@fontsource/ibm-plex-mono/400.css';
import '@xyflow/react/dist/style.css';
import './globals.css';

export const metadata: Metadata = {
  title: 'Stitchboard: build AI agents by drawing them',
  description: 'Draw an agent flow, run it on Mastra, test it, then publish it as an API or take the code.',
};
export const viewport: Viewport = { width: 'device-width', initialScale: 1, themeColor: '#1f2f78' };

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
