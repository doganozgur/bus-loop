import React, { useState } from 'react';
import { Coins, Map, Play, Plus, Settings } from 'lucide-react';
import { SupportedLang, translate } from '../services/i18n';

interface MainMenuProps {
  lang: SupportedLang;
  currentLevel: number;
  coins: number;
  interactive: boolean;
  onPlay: () => void;
  onOpenLevels: () => void;
  onOpenShop: () => void;
  onOpenSettings: () => void;
}

const EXIT_MS = 260;

export const MainMenu: React.FC<MainMenuProps> = ({
  lang,
  currentLevel,
  coins,
  interactive,
  onPlay,
  onOpenLevels,
  onOpenShop,
  onOpenSettings,
}) => {
  const [exiting, setExiting] = useState(false);

  const handlePlayClick = () => {
    if (!interactive || exiting) return;
    setExiting(true);
    setTimeout(() => {
      onPlay();
    }, EXIT_MS);
  };

  return (
    <div
      className={`menu-overlay ${exiting ? 'exiting' : ''} ${
        !interactive ? 'menu-non-interactive' : ''
      }`}
    >
      {/* Dedicated sunny park bus plaza backdrop */}
      <div className="splash-bg-blur menu-bg-blur" aria-hidden="true" />
      <div className="splash-art-stage" aria-hidden="true">
        <img
          src="/menu-bg.jpg"
          alt=""
          className="splash-hero-img"
          draggable={false}
        />
        <div className="splash-vignette" />
      </div>

      {/* Subtle floating sparkles */}
      <div className="splash-sparkles" aria-hidden="true">
        <span className="splash-sparkle s1" />
        <span className="splash-sparkle s2" />
        <span className="splash-sparkle s3" />
        <span className="splash-sparkle s4" />
      </div>

      {/* Minimal Top Bar: Coins (Shop) + Settings */}
      <div className="menu-top-bar">
        <button
          className="menu-coin-btn"
          onClick={onOpenShop}
          aria-label={translate(lang, 'modal.shop')}
        >
          <Coins size={16} strokeWidth={2.5} />
          <span>{coins.toLocaleString()}</span>
          <span className="menu-coin-plus" aria-hidden="true">
            <Plus size={12} strokeWidth={3} />
          </span>
        </button>

        <button
          className="icon-circle-btn"
          onClick={onOpenSettings}
          aria-label={translate(lang, 'modal.settings')}
        >
          <Settings size={18} strokeWidth={2.4} />
        </button>
      </div>

      {/* Centered Logo */}
      <div className="menu-header">
        <h1 className="splash-logo">
          <span className="splash-logo-main">{translate(lang, 'app.title')}</span>
        </h1>
      </div>

      {/* Bottom Action Area: Big Primary Play Button + Clean Levels Button */}
      <div className="menu-actions">
        <button className="menu-play-btn" onClick={handlePlayClick}>
          <span className="menu-play-row">
            <Play size={26} fill="currentColor" strokeWidth={2.2} />
            <span className="menu-play-label">{translate(lang, 'menu.play')}</span>
          </span>
          <span className="menu-play-level">
            {translate(lang, 'hud.level', { n: currentLevel })}
          </span>
        </button>

        <button className="menu-secondary-btn" onClick={onOpenLevels}>
          <Map size={16} strokeWidth={2.4} />
          <span>{translate(lang, 'modal.levels')}</span>
        </button>
      </div>
    </div>
  );
};
