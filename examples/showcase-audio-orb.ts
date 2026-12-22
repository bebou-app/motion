import {
  AudioOrb3D,
  Group3D,
  Node3D,
  spatialGlassLook,
  spring,
  Stage,
} from '../src/index.js';

/**
 * Flagship Showcase: Analytical 3D Audio-Reactive Orb (10s)
 *
 * Dark obsidian cinema stage + Spatial Cinema Glass HDR optics + hero AudioOrb3D
 * driven by real 1D audio FFT bands (or built-in 124 BPM groove) + live 3D orbiting
 * Camera3D + minimal 1D frequency spectrum bar + pointer parallax tilt.
 */
export default function showcaseAudioOrb(stage: Stage) {
  stage.background.setInitial('#05060C');
  const look = spatialGlassLook({
    bloomIntensity: 0.65,
    bloomThreshold: 0.88,
    edgeChromatic: 0.22,
    anamorphicStreak: 0.35,
    rimSpecular: 0.72,
  });
  stage.look = look;

  const rig = new Group3D({ id: 'audio-orb-rig', x: 0, y: 0, z: 0 });

  const orb = new AudioOrb3D({
    id: 'hero-audio-orb',
    x: 0,
    y: 28,
    z: 0,
    radius: 175,
    ribbons: 32,
    pearls: 56,
    reactivity: 1.05,
    bloomBoost: 0.9,
    palette: ['#38BDF8', '#6366F1', '#A855F7', '#F472B6', '#FFD23F'],
  });

  // Minimal analytical 1D frequency bar display synchronized with orb.sampleBands(t)
  const spectrumBar = new Node3D({
    id: 'audio-spectrum-bar',
    x: 0,
    y: -236,
    z: 36,
    width: 560,
    height: 84,
    bloomBoost: 0.45,
    castShadow: false,
  });
  spectrumBar.getDirtyHash = () => null;
  spectrumBar.renderSurface = (ctx, width, height, t) => {
    ctx.clearRect(0, 0, width, height);
    const bands = orb.sampleBands(t);
    const bars = 32;
    const padX = 20;
    const gap = 6;
    const usableW = width - padX * 2;
    const barW = Math.max(4, (usableW - gap * (bars - 1)) / bars);
    const baselineY = height - 14;
    const maxBarH = height - 28;

    for (let i = 0; i < bars; i++) {
      const u = i / (bars - 1);
      // Mirror symmetric 1D spectral envelope across bass -> mid -> high
      const distFromCenter = Math.abs(u - 0.5) * 2;
      const bandMix =
        distFromCenter < 0.35
          ? bands.bass
          : distFromCenter < 0.72
            ? bands.mid
            : bands.high;
      const harmonic = 0.68 + 0.32 * Math.sin(t * 6.5 + i * 0.75);
      const level = Math.max(0.08, Math.min(1, bandMix * harmonic * (1.08 - distFromCenter * 0.35)));
      const h = maxBarH * level;
      const x = padX + i * (barW + gap);
      const y = baselineY - h;

      const grad =
        typeof ctx.createLinearGradient === 'function'
          ? ctx.createLinearGradient(x, baselineY, x, y)
          : null;
      if (grad) {
        grad.addColorStop(0, 'rgba(56, 189, 248, 0.38)');
        grad.addColorStop(0.55, 'rgba(168, 85, 247, 0.85)');
        grad.addColorStop(1, 'rgba(255, 210, 63, 0.96)');
        ctx.fillStyle = grad;
      } else {
        ctx.fillStyle = '#38BDF8';
      }

      const r = Math.min(barW * 0.5, 4);
      ctx.beginPath();
      ctx.moveTo(x + r, y);
      ctx.lineTo(x + barW - r, y);
      ctx.arcTo(x + barW, y, x + barW, y + r, r);
      ctx.lineTo(x + barW, baselineY);
      ctx.lineTo(x, baselineY);
      ctx.lineTo(x, y + r);
      ctx.arcTo(x, y, x + r, y, r);
      ctx.closePath();
      ctx.fill();
    }
  };

  rig.add(orb, spectrumBar);
  stage.add(rig);

  // Subtle interactive pointer parallax tilt for live web embeds
  stage.onFrame((_t, _dt) => {
    const px = stage.pointer.x.value - 0.5;
    const py = stage.pointer.y.value - 0.5;
    rig.rotY.springTo(px * 22, spring.gentle);
    rig.rotX.springTo(-py * 14, spring.gentle);
  });

  // 10s choreographed 3D camera orbit + orb energy dynamics
  stage.camera.position.setInitial([0, 20, 920]);
  stage.camera.target.setInitial([0, 0, 0]);

  stage.act(({ at, all, chain }) => {
    chain(
      // Act 1 (0.0s - 2.6s): Hero dive-in & initial bloom swell
      all(
        stage.camera.flyTo(
          { x: -160, y: 42, z: 720, lookAt: orb },
          { duration: 2.6, ease: 'easeOutCubic' }
        ),
        orb.energy.fromTo(0.65, 1.15, { duration: 2.4, ease: 'easeOutCubic' })
      ),
      // Act 2 (2.6s - 6.2s): Sweeping low-angle cinema orbit around the orb
      all(
        stage.camera.flyTo(
          { x: 210, y: -34, z: 650, lookAt: orb },
          { duration: 3.6, ease: 'easeInOutCubic' }
        ),
        orb.spinSpeed.to(0.85, { duration: 2.2, ease: 'easeInOutSine' }),
        orb.energy.to(1.35, { duration: 1.8, ease: 'easeInOutSine' })
      ),
      // Act 3 (6.2s - 10.0s): Wide grand pullback & smooth settle
      all(
        stage.camera.flyTo(
          { x: 0, y: 18, z: 810, lookAt: [0, -10, 0] },
          { duration: 3.8, ease: 'easeInOutCubic' }
        ),
        orb.spinSpeed.to(0.45, { duration: 3.2, ease: 'easeOutCubic' }),
        orb.energy.to(1.0, { duration: 3.2, ease: 'easeOutCubic' })
      )
    );

    at(
      4.8,
      look.anamorphicStreak.to(0.55, { duration: 0.9, ease: 'easeOutCubic' }),
      look.bloomIntensity.to(0.82, { duration: 0.9, ease: 'easeOutCubic' })
    );
    at(
      6.4,
      look.anamorphicStreak.to(0.35, { duration: 2.2, ease: 'easeInOutCubic' }),
      look.bloomIntensity.to(0.65, { duration: 2.2, ease: 'easeInOutCubic' })
    );
  });

  return { rig, orb, spectrumBar, look };
}
