import React, { useEffect, useRef, useState } from 'react';
import { SupportedLang, translate } from '../services/i18n';

interface SplashScreenProps {
  isReady: boolean;
  lang: SupportedLang;
  onComplete: () => void;
}

const MIN_SPLASH_MS = 2600;
const EXIT_ANIM_MS = 450;

export const SplashScreen: React.FC<SplashScreenProps> = ({
  isReady,
  lang,
  onComplete,
}) => {
  const [progress, setProgress] = useState(0);
  const [exiting, setExiting] = useState(false);

  const isReadyRef = useRef(isReady);
  isReadyRef.current = isReady;

  const onCompleteRef = useRef(onComplete);
  onCompleteRef.current = onComplete;

  useEffect(() => {
    let rafId = 0;
    let finishTimer: ReturnType<typeof setTimeout> | null = null;
    let exitTimer: ReturnType<typeof setTimeout> | null = null;
    let completed = false;
    const startTime = performance.now();

    const tick = (now: number) => {
      const elapsed = now - startTime;
      const ratio = Math.min(1, elapsed / MIN_SPLASH_MS);
      // Smooth ease-out curve for natural loading feel
      const eased = 1 - Math.pow(1 - ratio, 2.2);

      if (!isReadyRef.current) {
        // Hold gracefully at 92% until background scene & progress finish loading
        setProgress(Math.min(92, eased * 92));
        rafId = requestAnimationFrame(tick);
        return;
      }

      const nextValue = Math.min(100, eased * 100);
      setProgress(nextValue);

      if (nextValue < 100) {
        rafId = requestAnimationFrame(tick);
      } else if (!completed) {
        completed = true;
        finishTimer = setTimeout(() => {
          setExiting(true);
          exitTimer = setTimeout(() => {
            onCompleteRef.current();
          }, EXIT_ANIM_MS);
        }, 180);
      }
    };

    rafId = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(rafId);
      if (finishTimer) clearTimeout(finishTimer);
      if (exitTimer) clearTimeout(exitTimer);
    };
  }, []);

  const pct = Math.round(progress);
  const statusKey =
    pct < 42 ? 'splash.step1' : pct < 88 ? 'splash.step2' : 'splash.step3';

  return (
    <div
      className={`splash-overlay ${exiting ? 'exiting' : ''}`}
      role="status"
      aria-live="polite"
      aria-label={translate(lang, statusKey)}
    >
      {/* Blurred scenic fill for ultra-wide / desktop screens */}
      <div className="splash-bg-blur" aria-hidden="true" />

      {/* Main animated-style illustration */}
      <div className="splash-art-stage" aria-hidden="true">
        <img
          src="/splash-hero.jpg"
          alt=""
          className="splash-hero-img"
          draggable={false}
        />
        <div className="splash-vignette" />
      </div>

      {/* Subtle floating light sparkles */}
      <div className="splash-sparkles" aria-hidden="true">
        <span className="splash-sparkle s1" />
        <span className="splash-sparkle s2" />
        <span className="splash-sparkle s3" />
        <span className="splash-sparkle s4" />
      </div>

      {/* Top Game Title */}
      <div className="splash-header">
        <h1 className="splash-logo">
          <span className="splash-logo-main">{translate(lang, 'app.title')}</span>
        </h1>
        <p className="splash-subtitle">{translate(lang, 'splash.subtitle')}</p>
      </div>

      {/* Bottom Loading Bar */}
      <div className="splash-footer">
        <div className="splash-status-row">
          <span className="splash-status-text">{translate(lang, statusKey)}</span>
          <span className="splash-percent">{pct}%</span>
        </div>

        <div className="splash-bar-track">
          <div
            className="splash-bar-fill"
            style={{ width: `${Math.max(4, progress)}%` }}
          >
            <span className="splash-bar-stripes" />
          </div>

          {/* Cute mini bus indicator riding the progress bar */}
          <div
            className="splash-mini-bus"
            style={{ left: `clamp(16px, ${progress}%, calc(100% - 16px))` }}
            aria-hidden="true"
          >
            <svg viewBox="0 0 36 22" width="32" height="20">
              <rect x="2" y="3" width="30" height="14" rx="4.5" fill="#fbbf24" stroke="#ffffff" strokeWidth="2" />
              <rect x="6" y="6" width="6" height="5" rx="1.5" fill="#e0f2fe" />
              <rect x="14" y="6" width="6" height="5" rx="1.5" fill="#e0f2fe" />
              <rect x="22" y="6" width="7" height="5" rx="1.5" fill="#bae6fd" />
              <rect x="3" y="12.5" width="28" height="2" fill="#f97316" />
              <circle cx="9.5" cy="17.5" r="3" fill="#1e293b" stroke="#ffffff" strokeWidth="1.2" />
              <circle cx="25.5" cy="17.5" r="3" fill="#1e293b" stroke="#ffffff" strokeWidth="1.2" />
            </svg>
          </div>
        </div>
      </div>
    </div>
  );
};
