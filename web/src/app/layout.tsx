import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'Motion — Programmatic video studio',
  description:
    'Interactive programmatic motion design studio powered by Canvas 2D, WebGPU directional motion blur, and client-side WebCodecs MP4 export.',
  icons: {
    icon: '/favicon.svg',
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
