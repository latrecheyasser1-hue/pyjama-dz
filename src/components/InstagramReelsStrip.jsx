import React, { useEffect, useMemo, useRef, useState } from 'react';

function ReelVideoCard({ reel, fallbackInstagramUrl, shouldLoadVideos }) {
  const videoRef = useRef(null);
  const cardRef = useRef(null);

  const targetHref = (reel.instagramUrl && reel.instagramUrl.trim())
    ? reel.instagramUrl.trim()
    : (fallbackInstagramUrl || 'https://www.instagram.com/pyjama_dz');

  useEffect(() => {
    if (!shouldLoadVideos) return;
    const videoEl = videoRef.current;
    const cardEl = cardRef.current;
    if (!videoEl || !cardEl) return;

    const tryPlay = () => {
      videoEl.muted = true;
      const p = videoEl.play();
      if (p && typeof p.catch === 'function') {
        p.catch(() => {});
      }
    };

    tryPlay();

    if (typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            tryPlay();
          } else {
            try { videoEl.pause(); } catch {}
          }
        });
      },
      { threshold: 0.15 }
    );

    io.observe(cardEl);
    return () => io.disconnect();
  }, [shouldLoadVideos, reel.videoUrl]);

  return (
    <a
      ref={cardRef}
      href={targetHref}
      target="_blank"
      rel="noopener noreferrer"
      className="pyjama-reel-card"
      title={reel.caption || 'مشاهدة الـ Reel على Instagram'}
    >
      {shouldLoadVideos && reel.videoUrl ? (
        <video
          ref={videoRef}
          src={reel.videoUrl}
          muted
          loop
          autoPlay
          playsInline
          preload="metadata"
          className="pyjama-reel-video"
        />
      ) : (
        <div className="pyjama-reel-placeholder" />
      )}

      {reel.caption && (
        <div className="pyjama-reel-bottom-overlay">
          <p className="pyjama-reel-caption">{reel.caption}</p>
        </div>
      )}
    </a>
  );
}

export default function InstagramReelsStrip({ rawReels, instagramProfileUrl }) {
  const sectionRef = useRef(null);
  const [shouldLoadVideos, setShouldLoadVideos] = useState(false);

  const reels = useMemo(() => {
    let parsed = rawReels;
    if (typeof parsed === 'string') {
      try { parsed = JSON.parse(parsed); } catch { parsed = []; }
    }
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (r) => r && typeof r.videoUrl === 'string' && (r.videoUrl.startsWith('http://') || r.videoUrl.startsWith('https://'))
    );
  }, [rawReels]);

  const isLocalHost = typeof window !== 'undefined' && /^(localhost|127\.0\.0\.1)$/i.test(window.location.hostname);

  useEffect(() => {
    if (shouldLoadVideos) return;
    const el = sectionRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      setShouldLoadVideos(true);
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setShouldLoadVideos(true);
          observer.disconnect();
        }
      },
      { rootMargin: '350px 0px' }
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, [shouldLoadVideos, reels.length]);

  const profileHref = instagramProfileUrl || 'https://www.instagram.com/pyjama_dz';
  const handleDisplay = useMemo(() => {
    try {
      const u = new URL(profileHref);
      const seg = u.pathname.replace(/^\/+|\/+$/g, '').split('/')[0];
      return seg ? `@${seg}` : '@pyjama_dz';
    } catch {
      return '@pyjama_dz';
    }
  }, [profileHref]);

  if (reels.length === 0 && !isLocalHost) {
    return null;
  }

  return (
    <section ref={sectionRef} className="pyjama-reels-section">
      <style>{`
        .pyjama-reels-section {
          width: 100%;
          max-width: 1280px;
          margin: 28px auto 0;
          padding: 28px 18px 34px;
          box-sizing: border-box;
        }
        .pyjama-reels-header {
          display: flex;
          flex-direction: column;
          align-items: center;
          text-align: center;
          gap: 8px;
          margin-bottom: 22px;
        }
        .pyjama-reels-badge {
          display: inline-flex;
          align-items: center;
          gap: 8px;
          padding: 6px 16px;
          border-radius: 999px;
          background: linear-gradient(135deg, #FDF2F8 0%, #FCE7F3 100%);
          border: 1px solid #FBCFE8;
          color: #9F1239;
          font-size: 0.82rem;
          font-weight: 800;
          text-decoration: none;
          transition: transform 0.2s ease, box-shadow 0.2s ease;
        }
        .pyjama-reels-badge:hover {
          transform: translateY(-1px);
          box-shadow: 0 4px 14px rgba(190, 18, 60, 0.15);
        }
        .pyjama-reels-title {
          margin: 0;
          font-size: 1.55rem;
          font-weight: 900;
          color: var(--burgundy-dark, #4A0E1C);
          letter-spacing: -0.01em;
        }
        .pyjama-reels-subtitle {
          margin: 0;
          font-size: 0.9rem;
          color: #64748B;
          font-weight: 600;
        }
        .pyjama-reels-track {
          display: flex;
          gap: 16px;
          overflow-x: auto;
          scroll-snap-type: x mandatory;
          -webkit-overflow-scrolling: touch;
          padding: 6px 4px 14px;
          justify-content: center;
        }
        .pyjama-reels-track::-webkit-scrollbar {
          height: 6px;
        }
        .pyjama-reels-track::-webkit-scrollbar-thumb {
          background: #E2E8F0;
          border-radius: 999px;
        }
        .pyjama-reel-card {
          position: relative;
          flex: 0 0 210px;
          width: 210px;
          aspect-ratio: 9 / 16;
          border-radius: 20px;
          overflow: hidden;
          background: linear-gradient(145deg, #2D0612, #580D22);
          box-shadow: 0 10px 26px rgba(74, 14, 28, 0.16);
          border: 2px solid rgba(251, 207, 232, 0.7);
          scroll-snap-align: start;
          text-decoration: none;
          display: block;
          transition: transform 0.28s cubic-bezier(0.22, 1, 0.36, 1), box-shadow 0.28s ease, border-color 0.28s ease;
        }
        .pyjama-reel-card:hover {
          transform: translateY(-6px) scale(1.015);
          box-shadow: 0 16px 34px rgba(131, 24, 67, 0.28);
          border-color: #E11D48;
        }
        .pyjama-reel-video,
        .pyjama-reel-placeholder {
          width: 100%;
          height: 100%;
          object-fit: cover;
          display: block;
        }
        .pyjama-reel-top-badge {
          position: absolute;
          top: 10px;
          right: 10px;
          background: rgba(15, 23, 42, 0.55);
          backdrop-filter: blur(6px);
          color: #FFFFFF;
          padding: 5px 10px;
          border-radius: 999px;
          font-size: 0.72rem;
          font-weight: 800;
          display: inline-flex;
          align-items: center;
          gap: 5px;
          border: 1px solid rgba(255,255,255,0.22);
          z-index: 2;
        }
        .pyjama-reel-bottom-overlay {
          position: absolute;
          left: 0;
          right: 0;
          bottom: 0;
          padding: 36px 12px 12px;
          background: linear-gradient(to top, rgba(15, 6, 10, 0.88) 0%, rgba(15, 6, 10, 0.42) 58%, transparent 100%);
          display: flex;
          flex-direction: column;
          align-items: flex-start;
          gap: 6px;
          direction: rtl;
          z-index: 2;
        }
        .pyjama-reel-caption {
          margin: 0;
          color: #FFFFFF;
          font-size: 0.84rem;
          font-weight: 800;
          line-height: 1.35;
          display: -webkit-box;
          -webkit-line-clamp: 2;
          -webkit-box-orient: vertical;
          overflow: hidden;
          text-align: right;
        }
        .pyjama-reel-cta {
          display: inline-flex;
          align-items: center;
          gap: 4px;
          font-size: 0.74rem;
          font-weight: 800;
          color: #FDE68A;
        }
        @media (max-width: 768px) {
          .pyjama-reels-section {
            padding: 20px 12px 26px;
          }
          .pyjama-reels-title {
            font-size: 1.28rem;
          }
          .pyjama-reels-track {
            justify-content: flex-start;
            gap: 12px;
            padding-inline: 4px;
          }
          .pyjama-reel-card {
            flex: 0 0 162px;
            width: 162px;
            border-radius: 16px;
          }
        }
      `}</style>

      {reels.length > 0 ? (
        <div className="pyjama-reels-track">
          {reels.map((reel, idx) => (
            <ReelVideoCard
              key={reel.id || idx}
              reel={reel}
              fallbackInstagramUrl={profileHref}
              shouldLoadVideos={shouldLoadVideos}
            />
          ))}
        </div>
      ) : (
        <div style={{
          maxWidth: '640px',
          margin: '0 auto',
          padding: '22px 18px',
          borderRadius: '16px',
          background: '#FFF1F2',
          border: '1.5px dashed #FDA4AF',
          textAlign: 'center',
          color: '#9F1239',
          fontWeight: 800,
          fontSize: '0.9rem',
          direction: 'rtl'
        }}>
          📱 معاينة شريط Instagram Reels جاهزة (Localhost فقط)!<br />
          <span style={{ fontWeight: 600, fontSize: '0.84rem', color: '#881337' }}>
            افتح لوحة التحكم <a href="/admin" style={{ color: '#BE123C', fontWeight: 900 }}>/admin</a> ← تبويب <strong>الإعدادات (Paramètres)</strong> بالأسفل لرفع فيديوهات الـ Reels وروابطها وتجربتها هنا مباشرة!
          </span>
        </div>
      )}
    </section>
  );
}
