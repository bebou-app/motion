import type { Metadata } from 'next';
import DocsExamples from '@/components/DocsExamples';

export const metadata: Metadata = {
  title: 'Live GPU Examples — Motion Docs',
  description:
    'Interactive live-rendered WebGPU examples grouped by style: Product & App Motion Design, GPU Particles (WebGPU Compute), Indie Video Games (HD-2D & CRT), and Anime & Film Optics.',
};

export default function DocsExamplesPage() {
  return <DocsExamples />;
}
