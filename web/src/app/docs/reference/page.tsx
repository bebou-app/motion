import type { Metadata } from 'next';
import DocsReference from '@/components/DocsReference';

export const metadata: Metadata = {
  title: 'TOML Scene & Layers Reference — Motion Docs',
  description:
    'Hand-authoring reference for bebou-motion scenes: root config, 3D camera keyframes, easings, all 23 layer types including WebGPU compute particles, pixel bitmap fonts, and WPM pacing.',
};

export default function DocsReferencePage() {
  return <DocsReference />;
}
