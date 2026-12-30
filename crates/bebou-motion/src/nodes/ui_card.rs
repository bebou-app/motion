//! Native zero-browser 3D UI card surface powered by `crate::ui::render_ui_tree`
//! with deterministic `UiNode::content_hash()` dirty caching.
//!
//! Replaces TypeScript `HtmlSurface` (`SVG <foreignObject>`) with either a static [`UiNode`]
//! or a reactive time-driven closure `Arc<dyn Fn(f64) -> UiNode + Send + Sync>`.

use std::any::Any;
use std::sync::Arc;

use parking_lot::Mutex;

use crate::canvas::Canvas2D;
use crate::stage::{Node3D, NodeContent, SurfaceBleed};
use crate::ui::{UiNode, compute_ui_bleed, render_ui_tree, render_ui_tree_in_rect};

use super::{eval_f64, fnv1a64_init, hash_f32, hash_i64, hash_str, hash_u64};

enum UiSource {
    Static {
        tree: UiNode,
        tree_hash: u64,
        bleed: SurfaceBleed,
    },
    Dynamic {
        builder: Arc<dyn Fn(f64) -> UiNode + Send + Sync>,
    },
}

struct CachedEval {
    t_bits: u64,
    hash: u64,
    bleed: SurfaceBleed,
    tree: UiNode,
}

struct UiCardContent {
    source: UiSource,
    cache: Mutex<Option<CachedEval>>,
}

impl UiCardContent {
    fn eval_cached(&self, t: f64) -> (u64, SurfaceBleed, Option<UiNode>) {
        match &self.source {
            UiSource::Static {
                tree_hash, bleed, ..
            } => (*tree_hash, *bleed, None),
            UiSource::Dynamic { builder } => {
                let t_bits = if t == 0.0 { 0.0_f64.to_bits() } else { t.to_bits() };
                {
                    let guard = self.cache.lock();
                    if let Some(cached) = guard.as_ref()
                        && cached.t_bits == t_bits
                    {
                        return (cached.hash, cached.bleed, Some(cached.tree.clone()));
                    }
                }
                let tree = builder(t);
                let hash = tree.content_hash();
                let bleed = compute_ui_bleed(&tree);
                *self.cache.lock() = Some(CachedEval {
                    t_bits,
                    hash,
                    bleed,
                    tree: tree.clone(),
                });
                (hash, bleed, Some(tree))
            }
        }
    }
}

impl NodeContent for UiCardContent {
    fn kind_name(&self) -> &'static str {
        "uiCard"
    }

    fn surface_bleed(&self, _node: &Node3D, t: f64, _use_live: bool) -> SurfaceBleed {
        let (_, bleed, _) = self.eval_cached(t);
        bleed
    }

    fn dirty_hash(&self, node: &Node3D, t: f64, use_live: bool) -> Option<u64> {
        let w = (eval_f64(&node.width, t, use_live).round() as i64).max(1);
        let h = (eval_f64(&node.height, t, use_live).round() as i64).max(1);
        let dpr = node.dpr_value().clamp(1.0, 4.0);
        let (content_hash, bleed, _) = self.eval_cached(t);

        let mut key = fnv1a64_init();
        key = hash_str(key, "uicard");
        key = hash_i64(key, w);
        key = hash_i64(key, h);
        key = hash_f32(key, dpr);
        key = hash_f32(key, bleed.x);
        key = hash_f32(key, bleed.y);
        key = hash_u64(key, content_hash);
        Some(key)
    }

    fn render_surface(&self, node: &Node3D, canvas: &mut Canvas2D, t: f64, use_live: bool) {
        let lw = eval_f64(&node.width, t, use_live).max(1.0) as f32;
        let lh = eval_f64(&node.height, t, use_live).max(1.0) as f32;
        let (_, bleed, dyn_tree) = self.eval_cached(t);
        let expanded = !bleed.is_zero()
            && canvas.width() >= lw + bleed.horizontal() - 0.5
            && canvas.height() >= lh + bleed.vertical() - 0.5;
        let draw = |tree: &UiNode, canvas: &mut Canvas2D| {
            if expanded {
                render_ui_tree_in_rect(tree, canvas, bleed.x, bleed.y, lw, lh);
            } else {
                render_ui_tree(tree, canvas);
            }
        };
        match &self.source {
            UiSource::Static { tree, .. } => draw(tree, canvas),
            UiSource::Dynamic { .. } => {
                if let Some(tree) = dyn_tree.as_ref() {
                    draw(tree, canvas);
                }
            }
        }
    }

    fn as_any(&self) -> &dyn Any {
        self
    }
}

/// Typed handle for a native 3D declarative Flexbox UI surface.
#[derive(Clone)]
pub struct UiCard {
    pub node: Node3D,
}

/// Alias matching the HTML-surface replacement naming convention.
pub type UiSurface = UiCard;

impl_node_builders!(UiCard);

impl UiCard {
    /// Creates a `UiCard` from a static [`UiNode`] tree (default `640×360`, DPR `2.0`).
    pub fn new(tree: UiNode) -> Self {
        Self::static_node(tree)
    }

    /// Creates a `UiCard` from a static [`UiNode`] tree with precomputed `content_hash()` and `surface_bleed()`.
    pub fn static_node(tree: UiNode) -> Self {
        let tree_hash = tree.content_hash();
        let bleed = compute_ui_bleed(&tree);
        let content = UiCardContent {
            source: UiSource::Static {
                tree,
                tree_hash,
                bleed,
            },
            cache: Mutex::new(None),
        };
        let node = Node3D::new(content)
            .size(640.0, 360.0)
            .cast_shadow(true)
            .dpr(2.0);
        Self { node }
    }

    /// Creates a time-reactive `UiCard` whose [`UiNode`] tree is evaluated at scene time `t`
    /// and cached via [`UiNode::content_hash()`].
    pub fn dynamic<F>(builder: F) -> Self
    where
        F: Fn(f64) -> UiNode + Send + Sync + 'static,
    {
        let content = UiCardContent {
            source: UiSource::Dynamic {
                builder: Arc::new(builder),
            },
            cache: Mutex::new(None),
        };
        let node = Node3D::new(content)
            .size(640.0, 360.0)
            .cast_shadow(true)
            .dpr(2.0);
        Self { node }
    }

    /// Creates a dynamic `UiCard` from an already-shared builder closure.
    pub fn dynamic_arc(builder: Arc<dyn Fn(f64) -> UiNode + Send + Sync>) -> Self {
        let content = UiCardContent {
            source: UiSource::Dynamic { builder },
            cache: Mutex::new(None),
        };
        let node = Node3D::new(content)
            .size(640.0, 360.0)
            .cast_shadow(true)
            .dpr(2.0);
        Self { node }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};

    use crate::math::Color;
    use crate::ui::{Align, Justify, col, text};

    #[test]
    fn static_card_caches_hash_and_renders_pixels() {
        let tree = col()
            .width(320.0)
            .height(160.0)
            .bg(Color::from_hex("#FFFFFF"))
            .radius(16.0)
            .padding(20.0)
            .justify(Justify::Center)
            .align(Align::Center)
            .child(text("Hello Rust").size(28.0).color(Color::from_hex("#18181B")));

        let card = UiCard::new(tree).size(320.0, 160.0);
        let h1 = card.content().dirty_hash(&card, 0.0, false).unwrap();
        let h2 = card.content().dirty_hash(&card, 2.5, false).unwrap();
        assert_eq!(h1, h2);

        let mut canvas = Canvas2D::new(320.0, 160.0, 1.0);
        card.content().render_surface(&card, &mut canvas, 0.0, false);
        let white_px = canvas
            .as_premul_rgba()
            .chunks_exact(4)
            .filter(|p| p[0] > 240 && p[1] > 240 && p[2] > 240 && p[3] > 240)
            .count();
        assert!(white_px > 20_000, "expected white card fill, got {white_px}");
    }

    #[test]
    fn dynamic_card_reuses_closure_eval_and_invalidates_on_content_change() {
        let calls = Arc::new(AtomicUsize::new(0));
        let calls_ref = Arc::clone(&calls);

        let card = UiCard::dynamic(move |t| {
            let _ = calls_ref.fetch_add(1, Ordering::Relaxed);
            let step = t.floor() as i32;
            col()
                .width(240.0)
                .height(120.0)
                .bg(Color::from_hex("#18181B"))
                .child(text(format!("step {step}")).color(Color::WHITE))
        })
        .size(240.0, 120.0);

        let h0 = card.content().dirty_hash(&card, 0.2, false).unwrap();
        assert_eq!(calls.load(Ordering::Relaxed), 1);

        // Rendering at the same timestamp reuses the cached tree.
        let mut canvas = Canvas2D::new(240.0, 120.0, 1.0);
        card.content().render_surface(&card, &mut canvas, 0.2, false);
        assert_eq!(calls.load(Ordering::Relaxed), 1);

        // Different t producing the same UiNode yields the exact same dirty hash.
        let h_same_step = card.content().dirty_hash(&card, 0.8, false).unwrap();
        assert_eq!(h0, h_same_step);
        assert_eq!(calls.load(Ordering::Relaxed), 2);

        // Next step changes the content hash.
        let h_next_step = card.content().dirty_hash(&card, 1.2, false).unwrap();
        assert_ne!(h0, h_next_step);
    }
}
