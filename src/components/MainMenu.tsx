import React, { useState } from 'react';
import {
  ArrowDownUp,
  Coins,
  Crown,
  Gift,
  Lock,
  Play,
  Plus,
  Settings,
  ShieldCheck,
  Shuffle,
  Sparkles,
  Trophy,
  Video,
  Zap,
} from 'lucide-react';
import { SupportedLang, translate } from '../services/i18n';
import {
  LEADERBOARD_UNLOCK_LEVEL,
  leaderboardService,
} from '../services/leaderboardService';
import { IapProductId, SHOP_CATALOG } from '../services/monetizationService';
import { AvatarBadge } from './ProfileModal';

export type MenuTab = 'shop' | 'home' | 'leaderboard';

interface MainMenuProps {
  lang: SupportedLang;
  currentLevel: number;
  highestLevel: number;
  coins: number;
  adsRemoved: boolean;
  playerName: string;
  avatarId: string;
  totalPassengersCollected: number;
  hasFreeSpin: boolean;
  interactive: boolean;
  onPlay: () => void;
  onOpenWheel: () => void;
  onOpenProfile: () => void;
  onOpenSettings: () => void;
  onFreeCoinsAd: () => void;
  onPurchase: (productId: IapProductId) => void;
}

const EXIT_MS = 260;

export const MainMenu: React.FC<MainMenuProps> = ({
  lang,
  currentLevel,
  highestLevel,
  coins,
  adsRemoved,
  playerName,
  avatarId,
  totalPassengersCollected,
  hasFreeSpin,
  interactive,
  onPlay,
  onOpenWheel,
  onOpenProfile,
  onOpenSettings,
  onFreeCoinsAd,
  onPurchase,
}) => {
  const [exiting, setExiting] = useState(false);
  const [activeTab, setActiveTab] = useState<MenuTab>('home');

  const leaderboardUnlocked = leaderboardService.isUnlocked(highestLevel);
  const leaderboardEntries = leaderboardUnlocked
    ? leaderboardService.getEntries({
        name: playerName,
        avatarId,
        level: highestLevel,
        passengers: totalPassengersCollected,
      })
    : [];

  const handlePlayClick = () => {
    if (!interactive || exiting) return;
    setExiting(true);
    setTimeout(() => {
      onPlay();
    }, EXIT_MS);
  };

  const isShopTab = activeTab === 'shop';
  const isRankTab = activeTab === 'leaderboard';
  const bgSrc = isShopTab
    ? '/shop-bg.jpg'
    : isRankTab
      ? '/rank-bg.jpg'
      : '/menu-bg.jpg';
  const bgBlurClass = isShopTab
    ? 'shop-bg-blur'
    : isRankTab
      ? 'rank-bg-blur'
      : 'menu-bg-blur';
  const vignetteClass = isShopTab
    ? 'splash-vignette shop-vignette'
    : isRankTab
      ? 'splash-vignette rank-vignette'
      : 'splash-vignette';
  const starterPack = SHOP_CATALOG.find((i) => i.id === 'starter_pack');
  const boosterBundle = SHOP_CATALOG.find((i) => i.id === 'booster_bundle');
  const removeAdsItem = SHOP_CATALOG.find((i) => i.id === 'remove_ads');
  const coinPacks = SHOP_CATALOG.filter(
    (i) => i.id === 'coins_small' || i.id === 'coins_medium'
  );
  const topThree = leaderboardEntries.slice(0, 3);
  const restEntries = leaderboardEntries.slice(3);

  return (
    <div
      className={`menu-overlay ${isShopTab ? 'shop-theme' : ''} ${
        isRankTab ? 'rank-theme' : ''
      } ${exiting ? 'exiting' : ''} ${!interactive ? 'menu-non-interactive' : ''}`}
    >
      {/* Dedicated backdrop per tab: Home / Shop / Leaderboard */}
      <div className={`splash-bg-blur ${bgBlurClass}`} aria-hidden="true" />
      <div className="splash-art-stage" aria-hidden="true">
        <img
          key={bgSrc}
          src={bgSrc}
          alt=""
          className="splash-hero-img"
          draggable={false}
        />
        <div className={vignetteClass} />
      </div>

      {/* Subtle floating sparkles */}
      <div className="splash-sparkles" aria-hidden="true">
        <span className="splash-sparkle s1" />
        <span className="splash-sparkle s2" />
        <span className="splash-sparkle s3" />
        <span className="splash-sparkle s4" />
      </div>

      {/* Top Bar: Square Profile Icon + Coins (Left) & Settings (Far Right) */}
      <div className="menu-top-bar">
        <div className="menu-top-left-row">
          <button
            className="menu-profile-square-btn"
            onClick={onOpenProfile}
            aria-label={translate(lang, 'profile.title')}
          >
            <AvatarBadge avatarId={avatarId} size="md" />
          </button>

          <button
            className="menu-coin-btn"
            onClick={() => setActiveTab('shop')}
            aria-label={translate(lang, 'modal.shop')}
          >
            <Coins size={16} strokeWidth={2.5} />
            <span>{coins.toLocaleString()}</span>
            <span className="menu-coin-plus" aria-hidden="true">
              <Plus size={12} strokeWidth={3} />
            </span>
          </button>
        </div>

        <button
          className="icon-circle-btn"
          onClick={onOpenSettings}
          aria-label={translate(lang, 'modal.settings')}
        >
          <Settings size={18} strokeWidth={2.4} />
        </button>
      </div>

      {/* Compact Floating Lucky Wheel Button (Upper-Left) */}
      {activeTab === 'home' && (
        <button
          className="menu-wheel-mini-btn"
          onClick={onOpenWheel}
          aria-label={translate(lang, 'menu.wheel')}
        >
          <span className="menu-wheel-icon" aria-hidden="true">
            <svg width="28" height="28" viewBox="0 0 24 24">
              <circle cx="12" cy="12" r="10.5" fill="#f59e0b" stroke="#ffffff" strokeWidth="1.6" />
              <path d="M12 12 L12 2.5 A9.5 9.5 0 0 1 21.5 12 Z" fill="#ef4444" />
              <path d="M12 12 L21.5 12 A9.5 9.5 0 0 1 12 21.5 Z" fill="#10b981" />
              <path d="M12 12 L12 21.5 A9.5 9.5 0 0 1 2.5 12 Z" fill="#0ea5e9" />
              <path d="M12 12 L2.5 12 A9.5 9.5 0 0 1 12 2.5 Z" fill="#f59e0b" />
              <circle cx="12" cy="12" r="3" fill="#fffbeb" stroke="#92400e" strokeWidth="1.2" />
            </svg>
          </span>
          {hasFreeSpin && <span className="menu-wheel-dot" aria-hidden="true" />}
        </button>
      )}

      {/* Main Content Area by Active Tab */}
      {activeTab === 'home' && (
        <>
          <div className="menu-header">
            <h1 className="splash-logo">
              <span className="splash-logo-main">{translate(lang, 'app.title')}</span>
            </h1>
          </div>

          <div className="menu-actions">
            <button className="menu-play-btn" onClick={handlePlayClick}>
              <span className="menu-play-row">
                <Play size={20} fill="currentColor" strokeWidth={2.2} />
                <span className="menu-play-label">
                  {translate(lang, 'hud.level', { n: currentLevel })}
                </span>
              </span>
            </button>
          </div>
        </>
      )}

      {activeTab === 'shop' && (
        <div className="shop-showcase-stage">
          <div className="shop-showcase-header">
            <Sparkles size={20} className="shop-header-sparkle" />
            <h2 className="shop-showcase-title">{translate(lang, 'shop.title')}</h2>
            <Sparkles size={20} className="shop-header-sparkle" />
          </div>

          <div className="shop-showcase-scroll">
            {/* Free Coins Video Card */}
            <button className="shop-free-banner" onClick={onFreeCoinsAd}>
              <div className="shop-free-icon-wrap">
                <Video size={26} strokeWidth={2.5} />
              </div>
              <div className="shop-free-info">
                <span className="shop-free-pill">
                  {translate(lang, 'shop.freeTag')}
                </span>
                <span className="shop-free-title">
                  {translate(lang, 'shop.freeCoinsAd')}
                </span>
              </div>
              <div className="shop-free-reward-chip">
                <Coins size={16} strokeWidth={2.6} />
                <span>+100</span>
              </div>
            </button>

            {/* Featured Hero Offer: Starter Pack */}
            {starterPack && (
              <div className="shop-hero-offer">
                <span className="shop-ribbon best">
                  {translate(lang, 'shop.bestValue')}
                </span>
                <div className="shop-hero-top">
                  <div className="shop-offer-emblem starter">
                    <Gift size={34} strokeWidth={2.3} />
                  </div>
                  <div className="shop-hero-copy">
                    <h3 className="shop-hero-title">
                      {translate(lang, 'shop.starterPack')}
                    </h3>
                    <p className="shop-hero-desc">
                      {translate(lang, 'shop.starterPackDesc')}
                    </p>
                  </div>
                </div>

                <div className="shop-reward-chips">
                  <span className="shop-chip no-ads">
                    <ShieldCheck size={14} strokeWidth={2.6} />
                    {translate(lang, 'shop.noAdsChip')}
                  </span>
                  <span className="shop-chip gold">
                    <Coins size={14} strokeWidth={2.6} />
                    +500
                  </span>
                  <span className="shop-chip vip">
                    <Crown size={14} strokeWidth={2.6} />
                    3x
                  </span>
                  <span className="shop-chip arrange">
                    <ArrowDownUp size={14} strokeWidth={2.6} />
                    3x
                  </span>
                  <span className="shop-chip jumble">
                    <Shuffle size={14} strokeWidth={2.6} />
                    3x
                  </span>
                </div>

                <button
                  className="shop-cta-btn hero"
                  onClick={() => onPurchase(starterPack.id)}
                >
                  {starterPack.priceLabel}
                </button>
              </div>
            )}

            {/* Special Offers Section */}
            <div className="shop-section-heading">
              {translate(lang, 'shop.specialOffers')}
            </div>

            {boosterBundle && (
              <div className="shop-big-card booster">
                <div className="shop-offer-emblem booster">
                  <Zap size={30} strokeWidth={2.4} />
                </div>
                <div className="shop-big-card-body">
                  <h3 className="shop-big-card-title">
                    {translate(lang, 'shop.boosterPack')}
                  </h3>
                  <div className="shop-reward-chips compact">
                    <span className="shop-chip vip">
                      <Crown size={13} strokeWidth={2.6} />
                      5x {translate(lang, 'booster.vip')}
                    </span>
                    <span className="shop-chip arrange">
                      <ArrowDownUp size={13} strokeWidth={2.6} />
                      5x {translate(lang, 'booster.arrange')}
                    </span>
                    <span className="shop-chip jumble">
                      <Shuffle size={13} strokeWidth={2.6} />
                      5x {translate(lang, 'booster.jumble')}
                    </span>
                  </div>
                </div>
                <button
                  className="shop-cta-btn"
                  onClick={() => onPurchase(boosterBundle.id)}
                >
                  {boosterBundle.priceLabel}
                </button>
              </div>
            )}

            {removeAdsItem && (
              <div className="shop-big-card noads">
                <div className="shop-offer-emblem noads">
                  <ShieldCheck size={30} strokeWidth={2.4} />
                </div>
                <div className="shop-big-card-body">
                  <h3 className="shop-big-card-title">
                    {translate(lang, 'shop.removeAds')}
                  </h3>
                  <p className="shop-big-card-desc">
                    {translate(lang, 'shop.removeAdsDesc')}
                  </p>
                </div>
                <button
                  className={`shop-cta-btn ${adsRemoved ? 'owned' : ''}`}
                  disabled={adsRemoved}
                  onClick={() => onPurchase(removeAdsItem.id)}
                >
                  {adsRemoved
                    ? translate(lang, 'shop.owned')
                    : removeAdsItem.priceLabel}
                </button>
              </div>
            )}

            {/* Coin Packs 2-Column Grid */}
            <div className="shop-section-heading">
              {translate(lang, 'shop.coinPacks')}
            </div>

            <div className="shop-coin-grid">
              {coinPacks.map((pack) => {
                const isPopular = pack.id === 'coins_medium';
                const titleKey =
                  pack.id === 'coins_small'
                    ? 'shop.coinsSmall'
                    : 'shop.coinsMedium';
                return (
                  <div
                    key={pack.id}
                    className={`shop-coin-card ${isPopular ? 'popular' : ''}`}
                  >
                    {isPopular && (
                      <span className="shop-ribbon pop">
                        {translate(lang, 'shop.popular')}
                      </span>
                    )}
                    <div
                      className={`shop-coin-emblem ${isPopular ? 'big' : ''}`}
                    >
                      <Coins size={isPopular ? 38 : 32} strokeWidth={2.3} />
                    </div>
                    <div className="shop-coin-amount">
                      {pack.coins?.toLocaleString()}
                    </div>
                    <div className="shop-coin-label">
                      {translate(lang, titleKey)}
                    </div>
                    <button
                      className="shop-cta-btn full"
                      onClick={() => onPurchase(pack.id)}
                    >
                      {pack.priceLabel}
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {activeTab === 'leaderboard' && (
        <div className="rank-showcase-stage">
          <div className="shop-showcase-header">
            <Trophy size={22} className="shop-header-sparkle" />
            <h2 className="shop-showcase-title">
              {translate(lang, 'leaderboard.title')}
            </h2>
            <Trophy size={22} className="shop-header-sparkle" />
          </div>

          <div className="rank-store-pill">
            <span>🎮</span>
            <span>{translate(lang, 'leaderboard.playStoreBadge')}</span>
          </div>

          {!leaderboardUnlocked ? (
            <div className="rank-locked-card">
              <div className="leaderboard-lock-circle">
                <Lock size={34} strokeWidth={2.5} />
              </div>
              <h3 className="leaderboard-locked-title">
                {translate(lang, 'leaderboard.lockedTitle')}
              </h3>
              <p className="leaderboard-locked-desc">
                {translate(lang, 'leaderboard.lockedDesc')}
              </p>
              <div className="leaderboard-progress-wrap">
                <div className="leaderboard-progress-bar">
                  <div
                    className="leaderboard-progress-fill"
                    style={{
                      width: `${Math.min(
                        100,
                        Math.round(
                          (Math.min(highestLevel, LEADERBOARD_UNLOCK_LEVEL) /
                            LEADERBOARD_UNLOCK_LEVEL) *
                            100
                        )
                      )}%`,
                    }}
                  />
                </div>
                <span className="leaderboard-progress-text">
                  {translate(lang, 'leaderboard.progress', {
                    current: Math.min(highestLevel, LEADERBOARD_UNLOCK_LEVEL),
                    target: LEADERBOARD_UNLOCK_LEVEL,
                  })}
                </span>
              </div>
            </div>
          ) : (
            <div className="rank-big-panel">
              {/* Top-3 Podium */}
              {topThree.length === 3 && (
                <div className="rank-podium">
                  {[topThree[1], topThree[0], topThree[2]].map((entry) => (
                    <div
                      key={entry.id}
                      className={`rank-podium-slot place-${entry.rank} ${
                        entry.isCurrentUser ? 'is-me' : ''
                      }`}
                    >
                      <span className="rank-podium-medal">
                        {entry.rank === 1 ? '👑' : entry.rank === 2 ? '🥈' : '🥉'}
                      </span>
                      <AvatarBadge
                        avatarId={entry.avatarId}
                        size={entry.rank === 1 ? 'md' : 'sm'}
                      />
                      <span className="rank-podium-name">{entry.name}</span>
                      <span className="rank-podium-lvl">
                        {translate(lang, 'leaderboard.levelShort', {
                          n: entry.level,
                        })}
                      </span>
                      <div className="rank-podium-step">#{entry.rank}</div>
                    </div>
                  ))}
                </div>
              )}

              {/* Big Full-Width Scrollable Leaderboard List */}
              <div className="rank-big-list">
                {restEntries.map((entry) => (
                  <div
                    key={entry.id}
                    className={`leaderboard-row big ${
                      entry.isCurrentUser ? 'is-me' : ''
                    }`}
                  >
                    <span className="leaderboard-rank">#{entry.rank}</span>
                    <AvatarBadge avatarId={entry.avatarId} size="sm" />
                    <div className="leaderboard-player-info">
                      <span className="leaderboard-player-name">
                        {entry.name}
                        {entry.isCurrentUser && (
                          <span className="leaderboard-you-pill">
                            {translate(lang, 'leaderboard.you')}
                          </span>
                        )}
                      </span>
                      <span className="leaderboard-player-sub">
                        {translate(lang, 'leaderboard.passengersShort', {
                          n: entry.passengers.toLocaleString(),
                        })}
                      </span>
                    </div>
                    <span className="leaderboard-level-pill">
                      {translate(lang, 'leaderboard.levelShort', {
                        n: entry.level,
                      })}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Bottom 3-Tab Navigation: Shop (Left) · Home (Center) · Ranking (Right) */}
      <nav className="menu-bottom-nav" aria-label="Menu Navigation">
        <button
          className={`menu-nav-item ${activeTab === 'shop' ? 'active' : ''}`}
          onClick={() => setActiveTab('shop')}
        >
          <span className="menu-nav-icon" aria-hidden="true">
            <img
              src="/icons/nav-shop.png"
              alt=""
              className="cartoon-nav-img"
              draggable={false}
            />
          </span>
          <span className="menu-nav-label">{translate(lang, 'nav.shop')}</span>
        </button>

        <button
          className={`menu-nav-item ${activeTab === 'home' ? 'active' : ''}`}
          onClick={() => setActiveTab('home')}
        >
          <span className="menu-nav-icon" aria-hidden="true">
            <img
              src="/icons/nav-home.png"
              alt=""
              className="cartoon-nav-img"
              draggable={false}
            />
          </span>
          <span className="menu-nav-label">{translate(lang, 'nav.home')}</span>
        </button>

        <button
          className={`menu-nav-item ${activeTab === 'leaderboard' ? 'active' : ''} ${
            !leaderboardUnlocked ? 'is-locked' : ''
          }`}
          onClick={() => setActiveTab('leaderboard')}
        >
          <span className="menu-nav-icon" aria-hidden="true">
            <img
              src="/icons/nav-rank.png"
              alt=""
              className="cartoon-nav-img"
              draggable={false}
            />
            {!leaderboardUnlocked && (
              <span className="menu-nav-lock-badge" aria-hidden="true">
                <Lock size={12} strokeWidth={3} />
              </span>
            )}
          </span>
          <span className="menu-nav-label">{translate(lang, 'nav.leaderboard')}</span>
        </button>
      </nav>
    </div>
  );
};
