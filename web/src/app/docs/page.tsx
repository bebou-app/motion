import type { Metadata } from 'next';
import DocsOverview from '@/components/DocsOverview';

export const metadata: Metadata = {
  title: 'Motion Docs — Programmatic Trailers & Live WebGPU Motion',
  description:
    'Documentation for bebou-motion: live WebGPU examples, combinable shaders, WGSL uniform reference, and TOML scene authoring guide.',
};

export default function DocsPage() {
  return <DocsOverview />;
}
