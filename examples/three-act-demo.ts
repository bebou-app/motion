import { alignTo, Group3D, Node3D, row, spring, Stage } from '../src/index.js';

export default function threeActDemo(stage: Stage) {
  const rig = new Group3D({ id: 'hero-rig', z: 0 });
  const cards = [
    new Node3D({ id: 'card-1', width: 260, height: 180, opacity: 0 }),
    new Node3D({ id: 'card-2', width: 260, height: 180, opacity: 0 }),
    new Node3D({ id: 'card-3', width: 260, height: 180, opacity: 0 }),
  ];
  const badge = new Node3D({ id: 'badge', width: 120, height: 36, opacity: 0 });

  rig.add(...row(cards, { gap: 32, y: 0 }), alignTo(badge, cards[1], 'top', 24));
  stage.add(rig);

  stage.act(({ at, chain, all, stagger }) => {
    // Act 1: Spatial camera dive + staggered card reveal
    chain(
      all(
        stage.camera.flyTo({ x: 0, y: 20, z: 680, lookAt: rig }, { ease: spring.snappy }),
        rig.rotY.to(-18, { duration: 0.8 }),
        stagger(0.12, cards.map((c) => c.opacity.to(1, { duration: 0.45 }))),
      ),
      // Act 2: Depth pop + badge highlight
      all(
        rig.z.to(120, { ease: spring.gentle }),
        badge.opacity.to(1, { duration: 0.35 }),
        cards[1].emissive.to(1.8, { duration: 0.5 }),
      ),
    );

    // Act 3: Wide hero orbit settle
    at(
      3.5,
      stage.camera.flyTo({ x: 180, y: 40, z: 820, lookAt: rig }, { duration: 1.4, ease: 'easeInOutCubic' }),
      rig.rotY.to(12, { duration: 1.4, ease: 'easeInOutCubic' }),
      stage.background.to('#111827', { duration: 1.2 }),
    );
  });

  return { rig, cards, badge };
}
