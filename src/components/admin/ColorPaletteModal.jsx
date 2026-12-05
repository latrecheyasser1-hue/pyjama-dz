import React, { useState, useRef, useEffect, useCallback } from 'react';
import { X, Check } from 'lucide-react';

function hexToHsv(hex) {
  let clean = String(hex || '').trim().replace(/^#/, '');
  if (clean.length === 3) clean = clean.split('').map(c => c + c).join('');
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return { h: 345, s: 80, v: 90 };
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  let h = 0;
  if (d !== 0) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h = h * 60;
    if (h < 0) h += 360;
  }
  const s = max === 0 ? 0 : (d / max) * 100;
  const v = max * 100;
  return { h, s, v };
}

function hsvToRgb(h, s, v) {
  const sn = Math.max(0, Math.min(100, s)) / 100;
  const vn = Math.max(0, Math.min(100, v)) / 100;
  const hn = ((h % 360) + 360) % 360;
  const c = vn * sn;
  const x = c * (1 - Math.abs(((hn / 60) % 2) - 1));
  const m = vn - c;
  let r = 0, g = 0, b = 0;
  if (hn < 60) { r = c; g = x; b = 0; }
  else if (hn < 120) { r = x; g = c; b = 0; }
  else if (hn < 180) { r = 0; g = c; b = x; }
  else if (hn < 240) { r = 0; g = x; b = c; }
  else if (hn < 300) { r = x; g = 0; b = c; }
  else { r = c; g = 0; b = x; }
  return [
    Math.round((r + m) * 255),
    Math.round((g + m) * 255),
    Math.round((b + m) * 255)
  ];
}

function hsvToHex(h, s, v) {
  const [r, g, b] = hsvToRgb(h, s, v);
  const toHex = (n) => n.toString(16).padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`.toUpperCase();
}

const WHEEL_SIZE = 250;

export default function ColorPaletteModal({
  initialColor = '#800020',
  onSelect,
  onClose
}) {
  const [hsv, setHsv] = useState(() => hexToHsv(initialColor));
  const wheelCanvasRef = useRef(null);
  const wheelBoxRef = useRef(null);
  const brightnessRef = useRef(null);
  const dragModeRef = useRef(null); // 'wheel' | 'brightness' | null

  const currentHex = hsvToHex(hsv.h, hsv.s, hsv.v);
  const fullBrightHex = hsvToHex(hsv.h, hsv.s, 100);

  // Draw crisp high-DPI HSV color wheel
  useEffect(() => {
    const canvas = wheelCanvasRef.current;
    if (!canvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const pxSize = Math.round(WHEEL_SIZE * dpr);
    canvas.width = pxSize;
    canvas.height = pxSize;
    const ctx = canvas.getContext('2d');
    const imgData = ctx.createImageData(pxSize, pxSize);
    const data = imgData.data;
    const radius = pxSize / 2;

    for (let y = 0; y < pxSize; y++) {
      for (let x = 0; x < pxSize; x++) {
        const dx = x - radius;
        const dy = y - radius;
        const dist = Math.sqrt(dx * dx + dy * dy);
        if (dist <= radius) {
          let angle = Math.atan2(dy, dx) * (180 / Math.PI);
          if (angle < 0) angle += 360;
          const sat = (dist / radius) * 100;
          const [r, g, b] = hsvToRgb(angle, sat, 100);
          const idx = (y * pxSize + x) * 4;
          data[idx] = r;
          data[idx + 1] = g;
          data[idx + 2] = b;
          // Smooth anti-aliased edge
          const edgeAlpha = dist > radius - 1.5 ? Math.max(0, (radius - dist) / 1.5) : 1;
          data[idx + 3] = Math.round(edgeAlpha * 255);
        }
      }
    }
    ctx.putImageData(imgData, 0, 0);
  }, []);

  const updateWheelFromPoint = useCallback((clientX, clientY) => {
    const el = wheelBoxRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const radius = rect.width / 2;
    const dx = clientX - cx;
    const dy = clientY - cy;
    const dist = Math.min(radius, Math.sqrt(dx * dx + dy * dy));
    let angle = Math.atan2(dy, dx) * (180 / Math.PI);
    if (angle < 0) angle += 360;
    const sat = (dist / radius) * 100;
    setHsv(prev => ({ ...prev, h: angle, s: sat }));
  }, []);

  const updateBrightnessFromPoint = useCallback((clientX) => {
    const el = brightnessRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const x = Math.max(0, Math.min(rect.width, clientX - rect.left));
    const v = (x / rect.width) * 100;
    setHsv(prev => ({ ...prev, v }));
  }, []);

  useEffect(() => {
    const handleMove = (e) => {
      if (!dragModeRef.current) return;
      const point = e.touches ? e.touches[0] : e;
      if (!point) return;
      if (dragModeRef.current === 'wheel') {
        updateWheelFromPoint(point.clientX, point.clientY);
      } else if (dragModeRef.current === 'brightness') {
        updateBrightnessFromPoint(point.clientX);
      }
    };
    const handleUp = () => {
      dragModeRef.current = null;
    };
    window.addEventListener('mousemove', handleMove);
    window.addEventListener('mouseup', handleUp);
    window.addEventListener('touchmove', handleMove, { passive: false });
    window.addEventListener('touchend', handleUp);
    window.addEventListener('touchcancel', handleUp);
    return () => {
      window.removeEventListener('mousemove', handleMove);
      window.removeEventListener('mouseup', handleUp);
      window.removeEventListener('touchmove', handleMove);
      window.removeEventListener('touchend', handleUp);
      window.removeEventListener('touchcancel', handleUp);
    };
  }, [updateWheelFromPoint, updateBrightnessFromPoint]);

  // Cursor position inside the wheel
  const rad = (hsv.h * Math.PI) / 180;
  const normR = (hsv.s / 100) * 50; // percentage of radius (0..50%)
  const thumbLeftPct = 50 + Math.cos(rad) * normR;
  const thumbTopPct = 50 + Math.sin(rad) * normR;

  return (
    <div
      onClick={onClose}
      style={{
        position: 'fixed',
        inset: 0,
        background: 'rgba(15, 23, 42, 0.58)',
        backdropFilter: 'blur(5px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 99999,
        padding: '16px'
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          position: 'relative',
          background: '#FFFFFF',
          borderRadius: '26px',
          padding: '24px 22px 20px',
          width: '100%',
          maxWidth: '310px',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: '18px',
          boxShadow: '0 24px 54px rgba(15, 23, 42, 0.28)'
        }}
      >
        {/* Minimal close icon */}
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          style={{
            position: 'absolute',
            top: '12px',
            right: '12px',
            width: '32px',
            height: '32px',
            borderRadius: '50%',
            border: 'none',
            background: '#F1F5F9',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            cursor: 'pointer'
          }}
        >
          <X size={17} color="#475569" />
        </button>

        {/* Smooth 360° Color Wheel */}
        <div
          ref={wheelBoxRef}
          onMouseDown={(e) => {
            dragModeRef.current = 'wheel';
            updateWheelFromPoint(e.clientX, e.clientY);
          }}
          onTouchStart={(e) => {
            dragModeRef.current = 'wheel';
            if (e.touches[0]) updateWheelFromPoint(e.touches[0].clientX, e.touches[0].clientY);
          }}
          style={{
            position: 'relative',
            width: `${WHEEL_SIZE}px`,
            height: `${WHEEL_SIZE}px`,
            borderRadius: '50%',
            cursor: 'crosshair',
            touchAction: 'none',
            userSelect: 'none',
            marginTop: '6px',
            boxShadow: '0 8px 26px rgba(15, 23, 42, 0.14)'
          }}
        >
          <canvas
            ref={wheelCanvasRef}
            style={{
              width: '100%',
              height: '100%',
              borderRadius: '50%',
              display: 'block',
              filter: `brightness(${Math.max(12, hsv.v)}%)`
            }}
          />
          {/* Draggable Color Thumb */}
          <div
            style={{
              position: 'absolute',
              left: `${thumbLeftPct}%`,
              top: `${thumbTopPct}%`,
              transform: 'translate(-50%, -50%)',
              width: '26px',
              height: '26px',
              borderRadius: '50%',
              background: currentHex,
              border: '3.5px solid #FFFFFF',
              boxShadow: '0 0 0 1.5px rgba(15, 23, 42, 0.45), 0 4px 12px rgba(0, 0, 0, 0.35)',
              pointerEvents: 'none'
            }}
          />
        </div>

        {/* Darkness / Brightness Slider (Black -> Full Color) */}
        <div
          ref={brightnessRef}
          onMouseDown={(e) => {
            dragModeRef.current = 'brightness';
            updateBrightnessFromPoint(e.clientX);
          }}
          onTouchStart={(e) => {
            dragModeRef.current = 'brightness';
            if (e.touches[0]) updateBrightnessFromPoint(e.touches[0].clientX);
          }}
          style={{
            position: 'relative',
            width: '100%',
            height: '22px',
            borderRadius: '999px',
            background: `linear-gradient(to right, #000000 0%, ${fullBrightHex} 100%)`,
            cursor: 'pointer',
            touchAction: 'none',
            userSelect: 'none',
            boxShadow: 'inset 0 0 0 1px rgba(15, 23, 42, 0.14)'
          }}
        >
          <div
            style={{
              position: 'absolute',
              left: `${hsv.v}%`,
              top: '50%',
              transform: 'translate(-50%, -50%)',
              width: '26px',
              height: '26px',
              borderRadius: '50%',
              background: currentHex,
              border: '3px solid #FFFFFF',
              boxShadow: '0 0 0 1.5px rgba(15, 23, 42, 0.45), 0 3px 8px rgba(0, 0, 0, 0.28)',
              pointerEvents: 'none'
            }}
          />
        </div>

        {/* Bottom Row: Live Color Circle + Check Confirm Button (Zero Text) */}
        <div style={{ width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px' }}>
          <div
            style={{
              width: '44px',
              height: '44px',
              borderRadius: '50%',
              background: currentHex,
              border: '2.5px solid #E2E8F0',
              boxShadow: '0 3px 10px rgba(0, 0, 0, 0.14)',
              flexShrink: 0
            }}
          />
          <button
            type="button"
            onClick={() => onSelect(currentHex)}
            aria-label="Confirm color"
            style={{
              flex: 1,
              height: '44px',
              borderRadius: '999px',
              border: 'none',
              background: 'linear-gradient(135deg, #800020 0%, #A91D3A 100%)',
              color: '#FFFFFF',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: 'pointer',
              boxShadow: '0 8px 20px rgba(128, 0, 32, 0.28)'
            }}
          >
            <Check size={22} strokeWidth={2.8} />
          </button>
        </div>
      </div>
    </div>
  );
}
