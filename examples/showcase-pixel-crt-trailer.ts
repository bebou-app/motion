import {
  Group3D,
  Node3D,
  pixelLook,
  spring,
  Stage,
  Terminal3D,
} from '../src/index.js';

/**
 * Flagship Showcase: Pre-Projected Pixel CRT Retro Trailer (10s)
 *
 * `pixelLook({ virtualHeight: 240, palette: 'amberP3', crt: true })` amber phosphor
 * retro terminal booting a WebGPU core, hard-cutting on cue into the crisp trailer emblem.
 */
export default function showcasePixelCrtTrailer(stage: Stage) {
  stage.background.setInitial('#120800');
  const look = pixelLook({
    virtualHeight: 240,
    palette: 'amberP3',
    outline: 0.35,
    dither: 0.4,
    crt: true,
  });
  stage.look = look;

  const rig = new Group3D({ id: 'crt-trailer-rig' });

  const terminal = new Terminal3D({
    id: 'amber-terminal',
    lines: [
      { text: 'SYS // BEBOU-MOTION KERNEL v2.0', kind: 'cmd' },
      { text: 'MOUNT WEBGPU COMPUTE PIPELINE... OK', kind: 'ok' },
      { text: 'VIRTUAL FRAMEBUFFER: 427x240 AMBER-P3', kind: 'out' },
      { text: 'LOCKING SONY PVM PHOSPHOR MASK...', kind: 'dim' },
      { text: 'IGNITION SEQUENCE ENGAGED', kind: 'ok' },
    ],
    prompt: '>',
    theme: 'dark',
    width: 860,
    height: 440,
    x: 0,
    y: 0,
    z: 0,
    progress: 0,
    bloomBoost: 0.5,
  });

  // Crisp vector emblem revealed on the hard CRT cut
  const emblem = new Node3D({
    id: 'crt-emblem',
    x: 0,
    y: 0,
    z: 40,
    width: 780,
    height: 300,
    opacity: 0,
    bloomBoost: 0.85,
    castShadow: false,
  });
  emblem.getDirtyHash = () => 'crt-emblem-v1';
  emblem.renderSurface = (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);

    // Bold retro double-frame border
    ctx.strokeStyle = '#FFB000';
    ctx.lineWidth = 6;
    ctx.strokeRect(18, 18, w - 36, h - 36);
    ctx.strokeStyle = '#FFF0A8';
    ctx.lineWidth = 2;
    ctx.strokeRect(30, 30, w - 60, h - 60);

    // Central geometric phosphor diamond crest
    const cx = w * 0.5;
    ctx.fillStyle = '#FFB000';
    ctx.beginPath();
    ctx.moveTo(cx, 54);
    ctx.lineTo(cx + 34, 88);
    ctx.lineTo(cx, 122);
    ctx.lineTo(cx - 34, 88);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = '#FFF0A8';
    ctx.font = '800 68px ui-monospace, "SF Mono", Menlo, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('MOTION // 240P', cx, h * 0.62);

    ctx.fillStyle = '#FFB000';
    ctx.font = '700 22px ui-monospace, "SF Mono", Menlo, monospace';
    ctx.fillText('SONY PVM CRT · PRE-PROJECTED 240P', cx, h * 0.82);
  };

  rig.add(terminal, emblem);
  stage.add(rig);

  stage.camera.position.setInitial([0, 30, 940]);
  stage.camera.target.setInitial([0, 0, 0]);

  stage.act(({ at, all, chain }) => {
    chain(
      // Act 1 (0.0s - 3.6s): Terminal boots up while camera pushes into tilted 3D angle
      all(
        terminal.run({ duration: 3.2 }),
        stage.camera.flyTo(
          { x: -120, y: 20, z: 740, lookAt: terminal },
          { duration: 3.2, ease: 'easeOutCubic' }
        ),
        rig.rotY.fromTo(-14, 6, { duration: 3.4, ease: 'easeInOutSine' })
      ),
      // Act 2 (3.6s - 6.0s): Crisp CRT hard cut + 3D camera sweep into the retro emblem
      all(
        terminal.opacity.to(0, { duration: 0 }),
        emblem.opacity.to(1, { duration: 0 }),
        emblem.scale.fromTo(0.84, 1.0, { duration: 0.45, ease: spring.snappy }),
        emblem.z.fromTo(-80, 40, { duration: 0.6, ease: 'easeOutCubic' }),
        stage.camera.flyTo(
          { x: 140, y: -16, z: 680, lookAt: emblem },
          { duration: 2.2, ease: 'easeInOutCubic' }
        )
      ),
      // Act 3 (6.0s - 10.0s): Hero centered lockup & smooth settle
      all(
        rig.rotY.to(0, { duration: 2.2, ease: spring.gentle }),
        stage.camera.flyTo(
          { x: 0, y: 0, z: 780, lookAt: emblem },
          { duration: 3.6, ease: 'easeOutCubic' }
        )
      )
    );

    at(5.8, emblem.scale.to(1.06, { duration: 1.6, ease: 'easeOutCubic' }));
  });

  return { rig, terminal, emblem, look };
}
