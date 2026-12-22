import { Group3D, Node3D, pixelLook, Stage } from '../src/index.js';

/**
 * Flagship Showcase: Gothic Castle 2.5D Pixel/CRT Parallax (12s, zero-text)
 *
 * Castlevania-inspired gothic medieval world rendered through pre-projected `pixelLook`
 * (240p SNES palette + Sony PVM CRT scanlines/mask/curvature) across 4 true 3D depth planes
 * (`z = -880, -420, 0, +180`) drawn with crisp analytical Canvas 2D vector silhouettes.
 */
export default function showcaseGothicCastle(stage: Stage) {
  stage.background.setInitial('#0B0718');
  const look = pixelLook({
    virtualHeight: 240,
    palette: 'snes',
    outline: 0.45,
    dither: 0.35,
    crt: {
      enabled: true,
      scanlines: 0.52,
      mask: 0.34,
      curvature: 0.08,
      bloom: 0.3,
    },
  });
  stage.look = look;

  const world = new Group3D({ id: 'gothic-world' });

  // Plane 1 (z = -880): Deep crimson-indigo night sky, huge glowing blood moon, jagged spires, drifting mist
  const skyPlane = new Node3D({
    id: 'plane-sky-castle',
    x: 0,
    y: 40,
    z: -880,
    width: 3200,
    height: 1500,
    castShadow: false,
  });
  skyPlane.getDirtyHash = () => null;
  skyPlane.renderSurface = (ctx, w, h, t) => {
    ctx.clearRect(0, 0, w, h);

    // Deep crimson-indigo nocturnal sky gradient
    if (typeof ctx.createLinearGradient === 'function') {
      const skyGrad = ctx.createLinearGradient(0, 0, 0, h);
      skyGrad.addColorStop(0, '#090514');
      skyGrad.addColorStop(0.45, '#1D0E2E');
      skyGrad.addColorStop(0.75, '#4A1228');
      skyGrad.addColorStop(1, '#1A0B1B');
      ctx.fillStyle = skyGrad;
    } else {
      ctx.fillStyle = '#1D0E2E';
    }
    ctx.fillRect(0, 0, w, h);

    // Huge glowing blood moon
    const moonX = w * 0.56;
    const moonY = h * 0.31;
    const moonR = 235;
    if (typeof ctx.createRadialGradient === 'function') {
      const moonHalo = ctx.createRadialGradient(moonX, moonY, moonR * 0.65, moonX, moonY, moonR * 2.1);
      moonHalo.addColorStop(0, 'rgba(220, 38, 64, 0.55)');
      moonHalo.addColorStop(0.55, 'rgba(136, 19, 55, 0.22)');
      moonHalo.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = moonHalo;
      ctx.beginPath();
      ctx.arc(moonX, moonY, moonR * 2.1, 0, Math.PI * 2);
      ctx.fill();

      const moonDisc = ctx.createRadialGradient(
        moonX - moonR * 0.2,
        moonY - moonR * 0.2,
        moonR * 0.1,
        moonX,
        moonY,
        moonR
      );
      moonDisc.addColorStop(0, '#FECDD3');
      moonDisc.addColorStop(0.35, '#F43F5E');
      moonDisc.addColorStop(0.82, '#9F1239');
      moonDisc.addColorStop(1, '#4C0519');
      ctx.fillStyle = moonDisc;
    } else {
      ctx.fillStyle = '#E11D48';
    }
    ctx.beginPath();
    ctx.arc(moonX, moonY, moonR, 0, Math.PI * 2);
    ctx.fill();

    // Distant jagged mountain ridge & gothic castle keep spires silhouette
    ctx.fillStyle = '#0D0817';
    ctx.beginPath();
    ctx.moveTo(0, h);
    ctx.lineTo(0, h * 0.72);
    ctx.lineTo(w * 0.14, h * 0.58);
    ctx.lineTo(w * 0.26, h * 0.66);
    ctx.lineTo(w * 0.38, h * 0.5);
    ctx.lineTo(w * 0.52, h * 0.58);
    ctx.lineTo(w * 0.68, h * 0.46);
    ctx.lineTo(w * 0.84, h * 0.61);
    ctx.lineTo(w, h * 0.54);
    ctx.lineTo(w, h);
    ctx.closePath();
    ctx.fill();

    // Castle towers & needle spires
    const towers: Array<[number, number, number, number]> = [
      [w * 0.34, h * 0.56, 86, 290],
      [w * 0.41, h * 0.51, 120, 380],
      [w * 0.49, h * 0.44, 150, 480],
      [w * 0.58, h * 0.49, 110, 390],
      [w * 0.66, h * 0.55, 92, 310],
    ];
    for (const [tx, ty, tw, th] of towers) {
      ctx.fillStyle = '#090612';
      ctx.fillRect(tx - tw * 0.5, ty, tw, th);
      // Needle spire roof
      ctx.beginPath();
      ctx.moveTo(tx - tw * 0.58, ty);
      ctx.lineTo(tx, ty - tw * 1.45);
      ctx.lineTo(tx + tw * 0.58, ty);
      ctx.closePath();
      ctx.fill();

      // Warm lit gothic slit windows
      ctx.fillStyle = '#F59E0B';
      for (let rowIdx = 0; rowIdx < 3; rowIdx++) {
        ctx.fillRect(tx - 16, ty + 38 + rowIdx * 48, 8, 22);
        ctx.fillRect(tx + 8, ty + 38 + rowIdx * 48, 8, 22);
      }
    }

    // Drifting nocturnal mist bands
    for (let m = 0; m < 4; m++) {
      const drift = ((t * (28 + m * 14) + m * 520) % (w + 700)) - 350;
      const my = h * (0.64 + m * 0.08);
      ctx.fillStyle = `rgba(190, 140, 210, ${(0.08 + m * 0.025).toFixed(3)})`;
      ctx.beginPath();
      ctx.ellipse(drift, my, 460, 42 + m * 10, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  };

  // Plane 2 (z = -420): Stone cathedral gothic arches, stained-glass lancets, swooping bats
  const cathedralPlane = new Node3D({
    id: 'plane-cathedral-arches',
    x: 0,
    y: 10,
    z: -420,
    width: 2600,
    height: 1120,
    castShadow: false,
  });
  cathedralPlane.getDirtyHash = () => null;
  cathedralPlane.renderSurface = (ctx, w, h, t) => {
    ctx.clearRect(0, 0, w, h);

    const archCount = 7;
    const spacing = w / archCount;
    for (let i = 0; i < archCount; i++) {
      const cx = (i + 0.5) * spacing;
      const pillarW = 74;
      const topY = h * 0.14;
      const archBaseY = h * 0.36;

      // Stone colonnade pillars
      ctx.fillStyle = '#1B1429';
      ctx.fillRect(cx - spacing * 0.5, topY, pillarW, h - topY);
      ctx.fillStyle = '#2B2140';
      ctx.fillRect(cx - spacing * 0.5 + 8, topY, 12, h - topY);

      // Pointed gothic stone arch header
      ctx.fillStyle = '#191326';
      ctx.beginPath();
      ctx.moveTo(cx - spacing * 0.5, topY);
      ctx.lineTo(cx + spacing * 0.5, topY);
      ctx.lineTo(cx + spacing * 0.5, archBaseY);
      ctx.quadraticCurveTo(cx + spacing * 0.22, topY + 60, cx, topY + 26);
      ctx.quadraticCurveTo(cx - spacing * 0.22, topY + 60, cx - spacing * 0.5, archBaseY);
      ctx.closePath();
      ctx.fill();

      // Tall stained-glass lancet window
      const winW = 72;
      const winH = 260;
      const winY = h * 0.32;
      ctx.fillStyle = i % 2 === 0 ? 'rgba(225, 29, 72, 0.55)' : 'rgba(245, 158, 11, 0.52)';
      ctx.beginPath();
      ctx.moveTo(cx - winW * 0.5, winY + winH);
      ctx.lineTo(cx - winW * 0.5, winY + 55);
      ctx.quadraticCurveTo(cx - winW * 0.45, winY + 12, cx, winY);
      ctx.quadraticCurveTo(cx + winW * 0.45, winY + 12, cx + winW * 0.5, winY + 55);
      ctx.lineTo(cx + winW * 0.5, winY + winH);
      ctx.closePath();
      ctx.fill();

      // Lead mullion tracery lines
      ctx.strokeStyle = '#0E0A17';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(cx, winY + 6);
      ctx.lineTo(cx, winY + winH);
      ctx.moveTo(cx - winW * 0.5, winY + 110);
      ctx.lineTo(cx + winW * 0.5, winY + 110);
      ctx.moveTo(cx - winW * 0.5, winY + 185);
      ctx.lineTo(cx + winW * 0.5, winY + 185);
      ctx.stroke();
    }

    // Swooping animated gothic bats
    ctx.fillStyle = '#090612';
    for (let b = 0; b < 9; b++) {
      const speed = 135 + (b % 3) * 45;
      const bx = ((w - ((t * speed + b * 310) % (w + 200))) + 100);
      const by = h * (0.2 + (b % 4) * 0.09) + Math.sin(t * 4.2 + b * 1.4) * 26;
      const flap = Math.sin(t * 14 + b * 2.1);
      const wingY = flap * 16;

      ctx.beginPath();
      ctx.moveTo(bx, by);
      ctx.quadraticCurveTo(bx - 16, by - 14 + wingY, bx - 30, by + wingY * 0.8);
      ctx.lineTo(bx - 12, by + 6);
      ctx.lineTo(bx, by + 10);
      ctx.lineTo(bx + 12, by + 6);
      ctx.lineTo(bx + 30, by + wingY * 0.8);
      ctx.quadraticCurveTo(bx + 16, by - 14 + wingY, bx, by);
      ctx.closePath();
      ctx.fill();
    }
  };

  // Plane 3 (z = 0): Cobblestone bridge + animated cloaked medieval hunter + glowing blade arc
  const bridgePlane = new Node3D({
    id: 'plane-cobblestone-bridge',
    x: 0,
    y: -140,
    z: 0,
    width: 2400,
    height: 620,
    castShadow: false,
  });
  bridgePlane.getDirtyHash = () => null;
  bridgePlane.renderSurface = (ctx, w, h, t) => {
    ctx.clearRect(0, 0, w, h);

    const deckY = h * 0.58;

    // Crenellated stone parapet behind bridge deck
    ctx.fillStyle = '#272038';
    ctx.fillRect(0, deckY - 38, w, 38);
    for (let x = 0; x < w; x += 96) {
      ctx.fillStyle = '#382E50';
      ctx.fillRect(x + 8, deckY - 62, 54, 24);
      ctx.fillStyle = '#1A1426';
      ctx.fillRect(x + 62, deckY - 38, 6, 38);
    }

    // Cobblestone bridge roadway & masonry blocks
    ctx.fillStyle = '#1E182B';
    ctx.fillRect(0, deckY, w, h - deckY);
    for (let row = 0; row < 5; row++) {
      const ry = deckY + 6 + row * 46;
      const offset = (row % 2) * 44;
      for (let x = -44; x < w + 88; x += 88) {
        ctx.fillStyle = (Math.floor(x / 88) + row) % 3 === 0 ? '#322947' : '#261F38';
        ctx.fillRect(x + offset + 3, ry, 80, 38);
      }
    }

    // Animated cloaked medieval hunter walking across the bridge
    const hunterX = w * 0.32 + t * 52;
    const stride = Math.sin(t * 7.5);
    const bob = Math.abs(Math.cos(t * 7.5)) * 6;
    const hy = deckY - 12 - bob;

    // Billowing crimson-lined cape
    const capeWave = Math.sin(t * 9.5) * 18;
    ctx.fillStyle = '#881337';
    ctx.beginPath();
    ctx.moveTo(hunterX - 8, hy - 96);
    ctx.quadraticCurveTo(hunterX - 52, hy - 58 + capeWave * 0.5, hunterX - 78, hy - 8 + capeWave);
    ctx.lineTo(hunterX - 24, hy - 14);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = '#110C1C';
    ctx.beginPath();
    ctx.moveTo(hunterX - 4, hy - 104);
    ctx.quadraticCurveTo(hunterX - 46, hy - 66 + capeWave * 0.4, hunterX - 66, hy - 16 + capeWave * 0.8);
    ctx.lineTo(hunterX - 10, hy - 22);
    ctx.closePath();
    ctx.fill();

    // Boots & striding legs
    ctx.strokeStyle = '#0F0A18';
    ctx.lineWidth = 11;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(hunterX - 2, hy - 42);
    ctx.lineTo(hunterX - 14 + stride * 18, hy + 2);
    ctx.moveTo(hunterX + 4, hy - 42);
    ctx.lineTo(hunterX + 12 - stride * 18, hy + 2);
    ctx.stroke();

    // Armored torso & hooded head
    ctx.fillStyle = '#1F1930';
    ctx.fillRect(hunterX - 16, hy - 98, 32, 58);
    ctx.fillStyle = '#D97706';
    ctx.fillRect(hunterX - 16, hy - 58, 32, 8);
    ctx.fillStyle = '#0E0A17';
    ctx.beginPath();
    ctx.arc(hunterX + 2, hy - 114, 17, 0, Math.PI * 2);
    ctx.fill();

    // Glowing holy whip / silver blade arc swinging periodically
    const whipPhase = (t * 0.65) % 1;
    const whipSwing = Math.sin(whipPhase * Math.PI);
    ctx.strokeStyle = '#FEF08A';
    ctx.lineWidth = 4.5;
    ctx.beginPath();
    ctx.moveTo(hunterX + 16, hy - 78);
    ctx.quadraticCurveTo(
      hunterX + 86,
      hy - 124 - whipSwing * 48,
      hunterX + 158,
      hy - 62 + Math.cos(t * 8) * 16
    );
    ctx.stroke();
  };

  // Two flickering stone wall-sconce torches on Plane 3 (z = +8) with bloomBoost: 0.9
  const createTorch = (id: string, x: number): Node3D => {
    const torch = new Node3D({
      id,
      x,
      y: -76,
      z: 8,
      width: 160,
      height: 220,
      bloomBoost: 0.9,
      castShadow: false,
    });
    torch.getDirtyHash = () => null;
    torch.renderSurface = (ctx, w, h, t) => {
      ctx.clearRect(0, 0, w, h);
      const cx = w * 0.5;
      const baseY = h * 0.62;
      const flicker = 0.85 + 0.15 * Math.sin(t * 23 + x) + 0.08 * Math.cos(t * 37);

      // Warm torchlight glow aura
      if (typeof ctx.createRadialGradient === 'function') {
        const aura = ctx.createRadialGradient(cx, baseY - 26, 6, cx, baseY - 26, 74 * flicker);
        aura.addColorStop(0, 'rgba(254, 240, 138, 0.92)');
        aura.addColorStop(0.35, 'rgba(249, 115, 22, 0.55)');
        aura.addColorStop(1, 'rgba(249, 115, 22, 0)');
        ctx.fillStyle = aura;
        ctx.beginPath();
        ctx.arc(cx, baseY - 26, 74 * flicker, 0, Math.PI * 2);
        ctx.fill();
      }

      // Iron wall-sconce bracket & stone chalice
      ctx.fillStyle = '#1C1629';
      ctx.fillRect(cx - 10, baseY, 20, 56);
      ctx.fillStyle = '#3B3054';
      ctx.beginPath();
      ctx.moveTo(cx - 22, baseY - 8);
      ctx.lineTo(cx + 22, baseY - 8);
      ctx.lineTo(cx + 12, baseY + 12);
      ctx.lineTo(cx - 12, baseY + 12);
      ctx.closePath();
      ctx.fill();

      // Analytical layered flame tongues
      const sway = Math.sin(t * 15 + x) * 6;
      ctx.fillStyle = '#EA580C';
      ctx.beginPath();
      ctx.moveTo(cx - 18, baseY - 8);
      ctx.quadraticCurveTo(cx - 20, baseY - 46 * flicker, cx + sway, baseY - 68 * flicker);
      ctx.quadraticCurveTo(cx + 20, baseY - 46 * flicker, cx + 18, baseY - 8);
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = '#FEF08A';
      ctx.beginPath();
      ctx.moveTo(cx - 10, baseY - 8);
      ctx.quadraticCurveTo(cx - 8, baseY - 32 * flicker, cx + sway * 0.5, baseY - 48 * flicker);
      ctx.quadraticCurveTo(cx + 8, baseY - 32 * flicker, cx + 10, baseY - 8);
      ctx.closePath();
      ctx.fill();

      // Rising glowing ember sparks
      ctx.fillStyle = '#FDE047';
      for (let e = 0; e < 7; e++) {
        const life = ((t * 1.15 + e * 0.17 + Math.abs(x) * 0.01) % 1);
        const ex = cx + Math.sin(life * 8 + e * 2.1) * 18;
        const ey = baseY - 34 - life * 72;
        const er = (1 - life) * 3.5;
        ctx.beginPath();
        ctx.arc(ex, ey, Math.max(1, er), 0, Math.PI * 2);
        ctx.fill();
      }
    };
    return torch;
  };

  const leftTorch = createTorch('torch-left', -240);
  const rightTorch = createTorch('torch-right', 290);

  // Plane 4 (z = +180): Foreground wrought-iron gate pillars sliding past in 3D parallax
  const foregroundGates = new Node3D({
    id: 'plane-foreground-gates',
    x: 0,
    y: -20,
    z: 180,
    width: 2200,
    height: 980,
    castShadow: false,
  });
  foregroundGates.getDirtyHash = () => 'gothic-gates-static-v1';
  foregroundGates.renderSurface = (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    const gatePositions = [w * 0.14, w * 0.52, w * 0.86];
    for (const gx of gatePositions) {
      // Heavy wrought-iron pillar
      ctx.fillStyle = '#080510';
      ctx.fillRect(gx - 28, h * 0.12, 56, h * 0.88);
      // Spiked gothic finial spearhead
      ctx.beginPath();
      ctx.moveTo(gx - 38, h * 0.16);
      ctx.lineTo(gx, h * 0.04);
      ctx.lineTo(gx + 38, h * 0.16);
      ctx.closePath();
      ctx.fill();
      // Vertical iron pickets flanking pillar
      for (const offset of [-64, 64]) {
        ctx.fillRect(gx + offset - 6, h * 0.32, 12, h * 0.68);
        ctx.beginPath();
        ctx.moveTo(gx + offset - 12, h * 0.34);
        ctx.lineTo(gx + offset, h * 0.25);
        ctx.lineTo(gx + offset + 12, h * 0.34);
        ctx.closePath();
        ctx.fill();
      }
    }
  };

  world.add(skyPlane, cathedralPlane, bridgePlane, leftTorch, rightTorch, foregroundGates);
  stage.add(world);

  // 12s sweeping 3D tracking shot across the gothic bridge
  stage.camera.position.setInitial([-360, -10, 760]);
  stage.camera.target.setInitial([-240, -18, -160]);

  stage.act(({ chain }) => {
    chain(
      stage.camera.flyTo(
        { x: 40, y: 12, z: 680, lookAt: [20, -12, -220] },
        { duration: 6.0, ease: 'easeInOutSine' }
      ),
      stage.camera.flyTo(
        { x: 390, y: -4, z: 740, lookAt: [260, -24, -180] },
        { duration: 6.0, ease: 'easeInOutSine' }
      )
    );
  });

  return {
    world,
    skyPlane,
    cathedralPlane,
    bridgePlane,
    leftTorch,
    rightTorch,
    foregroundGates,
    look,
  };
}
