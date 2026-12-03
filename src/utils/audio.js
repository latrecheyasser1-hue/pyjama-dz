// Authentic Shopify "Cha-Ching!" Order Notification Sound with Autoplay Unlock & Fallback
let lastSoundTimestamp = 0;
let cachedAudio = null;
let audioUnlocked = false;

const SHOPIFY_SOUND_SRC = '/shopify-cha-ching.mp3';

function getShopifyAudio() {
  if (typeof window === 'undefined' || typeof Audio === 'undefined') return null;
  if (!cachedAudio) {
    cachedAudio = new Audio(SHOPIFY_SOUND_SRC);
    cachedAudio.preload = 'auto';
    cachedAudio.volume = 1.0;
  }
  return cachedAudio;
}

// Unlock HTML5 Audio on first user interaction in backoffice so realtime background orders can play freely
if (typeof window !== 'undefined') {
  const unlockOnce = () => {
    if (audioUnlocked) return;
    const host = (window.location?.hostname || '').toLowerCase();
    const path = (window.location?.pathname || '').toLowerCase();
    const isBackoffice = host.startsWith('admin.') || /^\/(admin|ali|pos|cashier|emballage)/.test(path);
    if (!isBackoffice) return;

    audioUnlocked = true;
    try {
      const audio = getShopifyAudio();
      if (audio) {
        audio.muted = true;
        const p = audio.play();
        if (p && typeof p.then === 'function') {
          p.then(() => {
            audio.pause();
            audio.currentTime = 0;
            audio.muted = false;
          }).catch(() => {
            audio.muted = false;
          });
        } else {
          audio.muted = false;
        }
      }
    } catch {}
    window.removeEventListener('pointerdown', unlockOnce);
    window.removeEventListener('keydown', unlockOnce);
  };

  window.addEventListener('pointerdown', unlockOnce, { passive: true });
  window.addEventListener('keydown', unlockOnce, { passive: true });
}

function playFallbackSynthChaChing() {
  try {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) return;
    const ctx = new AudioContextClass();
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});

    const bell = (freq, delay, dur, vol) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, ctx.currentTime + delay);
      gain.gain.setValueAtTime(vol, ctx.currentTime + delay);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + delay + dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(ctx.currentTime + delay);
      osc.stop(ctx.currentTime + delay + dur);
    };

    bell(1318.5, 0, 0.09, 0.25);
    bell(2093.0, 0.08, 0.55, 0.35);
    bell(2637.0, 0.08, 0.45, 0.2);
  } catch {}
}

export const playNotificationSound = (forceManualTest = false) => {
  const now = Date.now();
  const isManual = forceManualTest === true || (typeof forceManualTest === 'object' && forceManualTest !== null);

  // Prevent duplicate triggers from realtime + state count running simultaneously, while letting manual clicks replay fast
  if (!isManual && now - lastSoundTimestamp < 2000) {
    return;
  }
  lastSoundTimestamp = now;

  try {
    const audio = getShopifyAudio();
    if (!audio) {
      playFallbackSynthChaChing();
      return;
    }

    audio.muted = false;
    audio.volume = 1.0;
    audio.currentTime = 0;
    const playPromise = audio.play();
    if (playPromise && typeof playPromise.catch === 'function') {
      playPromise.catch(() => {
        playFallbackSynthChaChing();
      });
    }
  } catch (e) {
    playFallbackSynthChaChing();
  }
};
