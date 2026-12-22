import {
  ditherLook,
  Group3D,
  Node3D,
  row,
  spring,
  Stage,
} from '../src/index.js';

/**
 * Flagship Showcase: 1-Bit Dither Kinetic Brand Reveal (9s)
 *
 * High-contrast `ditherLook` (`nothingRed`) on a bold kinetic 3D monolith rig paired
 * with a `stylize: false` razor-sharp floating HDR badge, then peeling via `look.mix`
 * `1 -> 0` into full-color HDR.
 */
export default function showcaseDitherAsciiBrand(stage: Stage) {
  stage.background.setInitial('#09090B');
  const look = ditherLook({
    mode: 'bayer4',
    palette: 'nothingRed',
    cellSize: 2,
    contrast: 1.18,
    mix: 1,
  });
  stage.look = look;

  const rig = new Group3D({ id: 'kinetic-brand-rig' });

  const makeMonolith = (id: string, indexLabel: string, metric: string, accent: string): Node3D => {
    const card = new Node3D({
      id,
      width: 280,
      height: 380,
      castShadow: true,
    });
    card.getDirtyHash = () => `monolith-${id}`;
    card.renderSurface = (ctx, w, h) => {
      ctx.clearRect(0, 0, w, h);

      // Matte architectural panel
      ctx.fillStyle = '#F5F5F7';
      ctx.fillRect(0, 0, w, h);

      // High-contrast top header bar
      ctx.fillStyle = '#18181B';
      ctx.fillRect(0, 0, w, 86);

      // Diagonal technical hatch accent
      ctx.strokeStyle = 'rgba(24, 24, 27, 0.14)';
      ctx.lineWidth = 3;
      for (let i = -h; i < w + h; i += 22) {
        ctx.beginPath();
        ctx.moveTo(i, 86);
        ctx.lineTo(i - 120, h);
        ctx.stroke();
      }

      // Red/accent calibration dot
      ctx.fillStyle = accent;
      ctx.beginPath();
      ctx.arc(w - 34, 43, 12, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#F8FAFC';
      ctx.font = '700 24px ui-monospace, "SF Mono", Menlo, monospace';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(indexLabel, 26, 44);

      ctx.fillStyle = '#18181B';
      ctx.font = '800 76px -apple-system, BlinkMacSystemFont, "Inter", system-ui, sans-serif';
      ctx.fillText(metric, 24, h * 0.56);

      ctx.fillStyle = '#52525B';
      ctx.font = '600 18px ui-monospace, "SF Mono", Menlo, monospace';
      ctx.fillText('SHADER-NATIVE · 3D', 26, h - 42);
    };
    return card;
  };

  const monoliths = [
    makeMonolith('mono-1', '01 // GPU', '120', '#EF4444'),
    makeMonolith('mono-2', '02 // HDR', 'AgX', '#3B82F6'),
    makeMonolith('mono-3', '03 // SIM', '0.0', '#F59E0B'),
  ];
  row(monoliths, { gap: 36, y: -12, z: 0 });
  monoliths[0].z.setInitial(-40);
  monoliths[1].z.setInitial(35);
  monoliths[2].z.setInitial(-40);

  // Razor-sharp floating HDR badge exempt from stage-wide 1-bit dither (`stylize: false`)
  const hdrBadge = new Node3D({
    id: 'hdr-sharp-badge',
    x: 0,
    y: 235,
    z: 95,
    width: 310,
    height: 62,
    stylize: false,
    bloomBoost: 0.55,
    castShadow: false,
  });
  hdrBadge.getDirtyHash = () => 'hdr-badge-v1';
  hdrBadge.renderSurface = (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    const r = 31;
    ctx.fillStyle = '#EF4444';
    ctx.beginPath();
    ctx.moveTo(r, 0);
    ctx.lineTo(w - r, 0);
    ctx.arcTo(w, 0, w, r, r);
    ctx.arcTo(w, h, w - r, h, r);
    ctx.lineTo(r, h);
    ctx.arcTo(0, h, 0, h - r, r);
    ctx.arcTo(0, 0, r, 0, r);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = '#FFFFFF';
    ctx.font = '700 20px ui-monospace, "SF Mono", Menlo, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('STYLIZE: FALSE · HDR', w * 0.5, h * 0.5 + 1);
  };

  rig.add(...monoliths, hdrBadge);
  stage.add(rig);

  // Interactive pointer tilt
  stage.onFrame(() => {
    const px = stage.pointer.x.value - 0.5;
    const py = stage.pointer.y.value - 0.5;
    hdrBadge.x.springTo(px * 44, spring.snappy);
    hdrBadge.y.springTo(235 - py * 26, spring.snappy);
  });

  stage.camera.position.setInitial([-260, 40, 880]);
  stage.camera.target.setInitial([0, 20, 0]);

  stage.act(({ at, all, chain, stagger }) => {
    chain(
      // Act 1 (0.0s - 2.6s): Kinetic 1-bit dither entrance & staggered monolith rotation
      all(
        stage.camera.flyTo(
          { x: 160, y: 20, z: 790, lookAt: rig },
          { duration: 2.6, ease: 'easeInOutCubic' }
        ),
        stagger(
          0.16,
          monoliths.map((m, idx) =>
            m.rotY.fromTo(idx === 1 ? -32 : 24, idx === 1 ? 0 : idx === 0 ? 14 : -14, {
              duration: 1.4,
              ease: spring.snappy,
            })
          )
        )
      ),
      // Act 2 (2.6s - 5.2s): Bold orbit while badge stays razor-sharp HDR over 1-bit dither
      all(
        rig.rotY.to(-16, { duration: 2.4, ease: 'easeInOutSine' }),
        stage.camera.flyTo(
          { x: -120, y: 65, z: 740, lookAt: monoliths[1] },
          { duration: 2.4, ease: 'easeInOutCubic' }
        )
      ),
      // Act 3 (5.2s - 9.0s): Smooth `look.mix` 1 -> 0 peel into full-color HDR
      all(
        look.mix.to(0, { duration: 1.8, ease: 'easeInOutCubic' }),
        rig.rotY.to(6, { duration: 3.4, ease: 'easeOutCubic' }),
        stage.camera.flyTo(
          { x: 0, y: 14, z: 840, lookAt: [0, 10, 0] },
          { duration: 3.4, ease: 'easeOutCubic' }
        )
      )
    );

    at(5.0, stage.background.to('#111827', { duration: 2.0, ease: 'easeInOutCubic' }));
  });

  return { rig, monoliths, hdrBadge, look };
}
