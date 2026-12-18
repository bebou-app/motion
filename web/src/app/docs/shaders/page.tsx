import type { Metadata } from 'next';
import DocsShaders from '@/components/DocsShaders';

export const metadata: Metadata = {
  title: 'Shaders & WGSL Reference — Motion Docs',
  description:
    'Complete reference for bebou-motion WebGPU shaders: combinable presets, per-act shaderCues, native-4K fixed HUD compositing, and all 26 WGSL uniforms.',
};

export default function DocsShadersPage() {
  return <DocsShaders />;
}
