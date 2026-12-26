import '@fontsource/baloo-2/600.css';
import '@fontsource/baloo-2/700.css';
import '@fontsource/mukta/400.css';
import '@fontsource/mukta/600.css';
import './globals.css';
import type { Metadata, Viewport } from 'next';

export const metadata: Metadata = {
  title: 'Twiggy Genie',
  description: 'Tell Genie what you feel like eating. It respects your diet, allergies and budget, and asks before it orders.',
};
export const viewport: Viewport = { themeColor: '#F7B500', width: 'device-width', initialScale: 1 };

export default function Layout({ children }: { children: React.ReactNode }) {
  return <html lang="en-IN"><body>{children}</body></html>;
}
