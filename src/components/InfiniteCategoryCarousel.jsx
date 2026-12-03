import React, { useEffect, useRef, useState, useCallback } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

/**
 * Luxury Mix of Option 4 (Curved Arc Wheel) + Option 5 (Cinematic Smooth Fade & Zoom)
 * - Zero top/bottom clipping (overflow-y: visible, generous stage height)
 * - Side neighbor cards clearly peek from left & right edges so swipeability is unmistakable
 * - Clean subtle side arrows + animated swipe cue (no dots underneath)
 * - 1 swipe = strictly 1 category step (zero white flash, 360° infinite circular loop)
 * - Crisp haptic vibration (navigator.vibrate) on every category switch
 */
export default function InfiniteCategoryCarousel({
  categories = [],
  renderCard,
  onSelectCategory,
  variant = 'category'
}) {
  const stageRef = useRef(null);
  const gestureRef = useRef({
    active: false,
    pointerType: 'touch',
    startX: 0,
    startY: 0,
    startTime: 0,
    lockedAxis: null,
    moved: false,
    lastDragX: 0
  });
  const isAnimatingRef = useRef(false);

  const [virtualStep, setVirtualStep] = useState(0);
  const [dragX, setDragX] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const [cardStep, setCardStep] = useState(265);

  const count = categories.length;
  const canLoop = count >= 2;

  useEffect(() => {
    const updateMetrics = () => {
      const w = typeof window !== 'undefined' ? window.innerWidth : 1024;
      if (w <= 480) {
        // Tight enough so left & right neighbor cards clearly peek on both edges of a 375–430px phone!
        setCardStep(Math.round(Math.min(w * 0.72, 286)) + 8);
      } else if (w <= 768) {
        setCardStep(Math.round(Math.min(w * 0.62, 315)) + 14);
      } else {
        setCardStep(345 + 24);
      }
    };
    updateMetrics();
    window.addEventListener('resize', updateMetrics, { passive: true });
    return () => window.removeEventListener('resize', updateMetrics);
  }, []);

  const triggerHaptic = useCallback(() => {
    try {
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        navigator.vibrate(14);
      }
    } catch {}
  }, []);

  const stepBy = useCallback((delta) => {
    if (!canLoop || isAnimatingRef.current) return;
    isAnimatingRef.current = true;
    triggerHaptic();
    setVirtualStep(prev => prev + delta);
    setTimeout(() => {
      isAnimatingRef.current = false;
    }, 280);
  }, [canLoop, triggerHaptic]);

  const handleTouchStart = (e) => {
    if (!canLoop || e.touches.length !== 1) return;
    const t = e.touches[0];
    gestureRef.current = {
      active: true,
      pointerType: 'touch',
      startX: t.clientX,
      startY: t.clientY,
      startTime: Date.now(),
      lockedAxis: null,
      moved: false,
      lastDragX: 0
    };
    setIsDragging(false);
  };

  const handleTouchMove = (e) => {
    const g = gestureRef.current;
    if (!g.active || e.touches.length !== 1) return;
    const t = e.touches[0];
    const dx = t.clientX - g.startX;
    const dy = t.clientY - g.startY;

    if (!g.lockedAxis) {
      if (Math.abs(dx) < 7 && Math.abs(dy) < 7) return;
      g.lockedAxis = Math.abs(dx) >= Math.abs(dy) ? 'x' : 'y';
      if (g.lockedAxis === 'x') {
        setIsDragging(true);
      }
    }

    if (g.lockedAxis !== 'x') return;

    g.moved = true;
    const maxPull = cardStep * 0.92;
    const clamped = Math.max(-maxPull, Math.min(maxPull, dx));
    g.lastDragX = clamped;
    setDragX(clamped);
  };

  const finishGesture = useCallback(() => {
    const g = gestureRef.current;
    if (!g.active) return;
    g.active = false;
    setIsDragging(false);

    if (g.lockedAxis === 'x') {
      const dx = g.lastDragX;
      const elapsed = Math.max(16, Date.now() - g.startTime);
      const velocity = Math.abs(dx) / elapsed;
      const threshold = Math.min(50, cardStep * 0.16);

      setDragX(0);
      if (Math.abs(dx) >= threshold || (Math.abs(dx) > 18 && velocity > 0.28)) {
        stepBy(dx < 0 ? 1 : -1);
      }
    } else {
      setDragX(0);
    }

    setTimeout(() => {
      gestureRef.current.moved = false;
      gestureRef.current.lockedAxis = null;
      gestureRef.current.lastDragX = 0;
    }, 60);
  }, [cardStep, stepBy]);

  const handleMouseDown = (e) => {
    if (!canLoop || e.button !== 0) return;
    gestureRef.current = {
      active: true,
      pointerType: 'mouse',
      startX: e.clientX,
      startY: e.clientY,
      startTime: Date.now(),
      lockedAxis: 'x',
      moved: false,
      lastDragX: 0
    };
    setIsDragging(true);
  };

  const handleMouseMove = (e) => {
    const g = gestureRef.current;
    if (!g.active || g.pointerType !== 'mouse') return;
    const dx = e.clientX - g.startX;
    if (Math.abs(dx) > 6) g.moved = true;
    const maxPull = cardStep * 0.92;
    const clamped = Math.max(-maxPull, Math.min(maxPull, dx));
    g.lastDragX = clamped;
    setDragX(clamped);
  };

  const handleMouseUp = () => {
    if (gestureRef.current.active && gestureRef.current.pointerType === 'mouse') {
      finishGesture();
    }
  };

  if (count === 0) return null;

  const offsets = canLoop ? [-2, -1, 0, 1, 2] : [0];
  const dragRatio = cardStep > 0 ? dragX / cardStep : 0;

  return (
    <div className={`pyjama-arc-carousel ${variant === 'product' ? 'is-product-variant' : ''}`} dir="ltr">
      <style>{`
        .pyjama-arc-carousel {
          position: relative;
          width: 100%;
          max-width: 1240px;
          margin: 0 auto;
          padding: 18px 0 26px;
          overflow-x: clip;
          overflow-y: visible;
          user-select: none;
        }
        .pyjama-arc-stage {
          position: relative;
          width: 100%;
          height: 555px;
          display: flex;
          align-items: center;
          justify-content: center;
          touch-action: pan-y;
          cursor: grab;
        }
        .pyjama-arc-stage.is-dragging {
          cursor: grabbing;
        }
        .pyjama-arc-slot {
          position: absolute;
          top: 48%;
          left: 50%;
          width: 340px;
          max-width: 72vw;
          will-change: transform, opacity;
          transform-origin: center center;
        }
        .pyjama-arc-slot.is-animated {
          transition:
            transform 0.50s cubic-bezier(0.22, 1, 0.36, 1),
            opacity 0.44s cubic-bezier(0.22, 1, 0.36, 1);
        }
        .pyjama-arc-slot .mazyoud-framed-category-card {
          margin: 0 !important;
          width: 100% !important;
          max-width: 100% !important;
          border-radius: 22px !important;
          transition: box-shadow 0.4s ease, border-color 0.4s ease;
        }
        .pyjama-arc-slot.is-center .mazyoud-framed-category-card,
        .pyjama-arc-slot.is-center .pyjama-hotsale-card {
          border-color: rgba(128, 0, 32, 0.36) !important;
          box-shadow: 0 20px 44px rgba(74, 14, 28, 0.16), 0 0 0 1.5px rgba(217, 119, 6, 0.24) !important;
        }
        .pyjama-arc-slot .mazyoud-framed-image-box,
        .pyjama-arc-slot .pyjama-hotsale-img-wrap {
          overflow: hidden !important;
        }
        .pyjama-arc-slot .mazyoud-framed-cat-img,
        .pyjama-arc-slot .pyjama-hotsale-img {
          transform: scale(var(--arc-img-zoom, 1));
          transition: transform 0.54s cubic-bezier(0.22, 1, 0.36, 1);
          will-change: transform;
        }
        .pyjama-arc-slot.is-dragging-slot .mazyoud-framed-cat-img,
        .pyjama-arc-slot.is-dragging-slot .pyjama-hotsale-img {
          transition: none;
        }
        .pyjama-arc-carousel.is-product-variant .pyjama-arc-stage {
          height: 515px;
        }
        .pyjama-arc-nav {
          position: absolute;
          top: 48%;
          transform: translateY(-50%);
          z-index: 40;
          width: 42px;
          height: 42px;
          border-radius: 50%;
          border: 1.5px solid rgba(128, 0, 32, 0.24);
          background: rgba(255, 255, 255, 0.92);
          backdrop-filter: blur(8px);
          color: #800020;
          display: flex;
          align-items: center;
          justify-content: center;
          cursor: pointer;
          box-shadow: 0 6px 20px rgba(74, 14, 28, 0.18);
          transition: all 0.22s ease;
        }
        .pyjama-arc-nav:hover {
          background: #800020;
          color: #FFFFFF;
          transform: translateY(-50%) scale(1.08);
        }
        .pyjama-arc-nav.prev { left: 10px; }
        .pyjama-arc-nav.next { right: 10px; }
        @keyframes pyjamaSwipeNudgeLeft {
          0%, 100% { transform: translateX(0); opacity: 0.7; }
          50% { transform: translateX(-4px); opacity: 1; }
        }
        @keyframes pyjamaSwipeNudgeRight {
          0%, 100% { transform: translateX(0); opacity: 0.7; }
          50% { transform: translateX(4px); opacity: 1; }
        }
        .pyjama-arc-swipe-cue {
          display: flex;
          align-items: center;
          justify-content: center;
          gap: 10px;
          margin-top: 4px;
          color: #800020;
          font-size: 0.82rem;
          font-weight: 800;
          letter-spacing: 0.01em;
        }
        .pyjama-arc-swipe-cue .cue-arrow-l {
          display: inline-flex;
          animation: pyjamaSwipeNudgeLeft 1.5s ease-in-out infinite;
        }
        .pyjama-arc-swipe-cue .cue-arrow-r {
          display: inline-flex;
          animation: pyjamaSwipeNudgeRight 1.5s ease-in-out infinite;
        }
        @media (max-width: 768px) {
          .pyjama-arc-carousel {
            padding: 10px 0 18px;
          }
          .pyjama-arc-stage {
            height: 495px;
          }
          .pyjama-arc-carousel.is-product-variant .pyjama-arc-stage {
            height: 460px;
          }
          .pyjama-arc-slot {
            width: min(72vw, 286px);
          }
          .pyjama-arc-slot .mazyoud-framed-category-card {
            padding: 14px 12px 16px !important;
          }
          .pyjama-arc-slot .mazyoud-framed-cat-tag,
          .pyjama-arc-slot .mazyoud-framed-cat-count {
            white-space: nowrap;
            font-size: 0.69rem;
            padding: 4px 9px;
          }
          .pyjama-arc-nav {
            width: 34px;
            height: 34px;
            background: rgba(255, 255, 255, 0.88);
          }
          .pyjama-arc-nav.prev { left: 6px; }
          .pyjama-arc-nav.next { right: 6px; }
        }
      `}</style>

      {canLoop && (
        <>
          <button
            type="button"
            className="pyjama-arc-nav prev"
            onClick={() => stepBy(-1)}
            aria-label="القسم السابق"
          >
            <ChevronLeft size={20} />
          </button>
          <button
            type="button"
            className="pyjama-arc-nav next"
            onClick={() => stepBy(1)}
            aria-label="القسم التالي"
          >
            <ChevronRight size={20} />
          </button>
        </>
      )}

      <div
        ref={stageRef}
        className={`pyjama-arc-stage ${isDragging ? 'is-dragging' : ''}`}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={finishGesture}
        onTouchCancel={finishGesture}
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
        onMouseLeave={handleMouseUp}
      >
        {offsets.map((offset) => {
          const slotVirtualIdx = virtualStep + offset;
          const catIdx = ((slotVirtualIdx % count) + count) % count;
          const cat = categories[catIdx];
          if (!cat) return null;

          // Mix of Option 4 (Curved Arc) + Option 5 (Cinematic Smooth Fade & Zoom)
          const pos = offset + dragRatio;
          const absPos = Math.abs(pos);

          const translateX = pos * cardStep;
          const arcDropY = Math.min(44, pos * pos * 22);
          const arcRotateDeg = Math.max(-8, Math.min(8, pos * 4.5));
          const cardScale = Math.max(0.82, 1 - absPos * 0.11);
          // Keep left & right neighbor cards clearly visible (0.72) so user immediately sees more cards to swipe!
          const opacity = absPos > 1.55 ? 0 : Math.max(0.25, 1 - absPos * 0.30);
          const imgZoom = absPos < 0.35 ? 1.04 : 0.97;
          const zIndex = Math.round(30 - absPos * 10);

          const isCenter = offset === 0;

          return (
            <div
              key={slotVirtualIdx}
              className={`pyjama-arc-slot ${!isDragging ? 'is-animated' : 'is-dragging-slot'} ${isCenter ? 'is-center' : ''}`}
              style={{
                transform: `translate3d(calc(-50% + ${translateX.toFixed(1)}px), calc(-50% + ${arcDropY.toFixed(1)}px), 0) scale(${cardScale.toFixed(3)}) rotate(${arcRotateDeg.toFixed(2)}deg)`,
                opacity: opacity.toFixed(3),
                zIndex,
                pointerEvents: absPos > 1.25 ? 'none' : 'auto',
                '--arc-img-zoom': imgZoom
              }}
              onClickCapture={(e) => {
                if (gestureRef.current.moved) {
                  e.preventDefault();
                  e.stopPropagation();
                }
              }}
            >
              <div style={{ width: '100%' }}>
                {renderCard(cat, catIdx, (catId) => {
                  if (gestureRef.current.moved) return;
                  if (!isCenter) {
                    stepBy(offset > 0 ? 1 : -1);
                    return;
                  }
                  triggerHaptic();
                  onSelectCategory(catId);
                })}
              </div>
            </div>
          );
        })}
      </div>

      {/* Subtle Animated Swipe Cue (No Dots) */}
      {canLoop && (
        <div className="pyjama-arc-swipe-cue" dir="rtl">
          <span className="cue-arrow-r"><ChevronRight size={16} /></span>
          <span>اسحبي يميناً أو يساراً</span>
          <span className="cue-arrow-l"><ChevronLeft size={16} /></span>
        </div>
      )}
    </div>
  );
}
