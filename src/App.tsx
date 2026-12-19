import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowDownUp,
  Coins,
  Crown,
  Home,
  Lock,
  Play,
  RotateCcw,
  Settings,
  ShoppingBag,
  Shuffle,
  Trophy,
  Video,
  X,
} from 'lucide-react';
import { soundService } from './audio/soundService';
import { MainMenu } from './components/MainMenu';
import { ProfileModal } from './components/ProfileModal';
import {
  formatWheelRewardLabel,
  SpinWheelModal,
  WheelReward,
} from './components/SpinWheelModal';
import { SplashScreen } from './components/SplashScreen';
import { GameEngine } from './engine/gameEngine';
import {
  LOOP_PATH_VARIANT_IDS,
  LOOP_PATH_VARIANTS,
  resolveLoopPathVariant,
} from './engine/passengerLoop';
import {
  BOOSTER_UNLOCK_LEVELS,
  BoosterType,
  GamePhase,
  LoopVariantPreference,
} from './engine/types';
import { getLevelById, getTargetPassengersForLevel, MAX_LEVEL } from './levels/levels';
import { GameScene } from './render/GameScene';
import {
  LANGUAGE_LABELS,
  LanguagePreference,
  resolveLanguage,
  SUPPORTED_LANGS,
  translate,
} from './services/i18n';
import {
  IapProductId,
  monetizationService,
  SHOP_CATALOG,
} from './services/monetizationService';
import { leaderboardService } from './services/leaderboardService';
import {
  getDefaultProgress,
  loadProgress,
  PlayerProgress,
  saveProgress,
} from './services/storageService';

type AppScreen = 'splash' | 'menu' | 'game';

type ActiveModal =
  | null
  | 'pause'
  | 'shop'
  | 'levels'
  | 'wheel'
  | 'profile'
  | 'unlock_slot'
  | 'win'
  | 'stuck';

const SLOT_UNLOCK_COIN_COST = 100;

function getTodayDateKey(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export const App: React.FC = () => {
  const canvasHostRef = useRef<HTMLDivElement | null>(null);
  const sceneRef = useRef<GameScene | null>(null);
  const engineRef = useRef<GameEngine | null>(null);
  const boardingBusyRef = useRef(false);
  const boardingStreakRef = useRef(0);
  const pendingPassengersRef = useRef(0);

  const [progress, setProgress] = useState<PlayerProgress>(getDefaultProgress);
  const [loaded, setLoaded] = useState(false);
  const [sceneReady, setSceneReady] = useState(false);
  const [screen, setScreen] = useState<AppScreen>('splash');
  const [phase, setPhase] = useState<GamePhase>('playing');
  const [queueCount, setQueueCount] = useState(0);
  const [waveInfo, setWaveInfo] = useState({ current: 1, total: 1 });
  const [vipMode, setVipMode] = useState(false);
  const [modal, setModal] = useState<ActiveModal>(null);
  const [pendingSlotIndex, setPendingSlotIndex] = useState<number | null>(null);
  const [winDoubleClaimed, setWinDoubleClaimed] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const progressRef = useRef(progress);
  progressRef.current = progress;

  const effectiveLang = resolveLanguage(progress.language);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    document.title = translate(effectiveLang, 'app.title');
    document.documentElement.lang = effectiveLang;
  }, [effectiveLang]);

  const t = useCallback(
    (key: string, params?: Record<string, string | number>) =>
      translate(effectiveLang, key, params),
    [effectiveLang]
  );

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => {
      setToast((cur) => (cur === msg ? null : cur));
    }, 2100);
  }, []);

  const persistProgress = useCallback((updater: (prev: PlayerProgress) => PlayerProgress) => {
    setProgress((prev) => {
      const next = updater(prev);
      saveProgress(next);
      return next;
    });
  }, []);

  const flushPendingPassengers = useCallback(() => {
    const delta = pendingPassengersRef.current;
    if (delta <= 0) return;
    pendingPassengersRef.current = 0;
    persistProgress((p) => ({
      ...p,
      totalPassengersCollected: p.totalPassengersCollected + delta,
    }));
  }, [persistProgress]);

  const syncUiFromEngine = useCallback(() => {
    const engine = engineRef.current;
    if (!engine) return;
    setQueueCount(engine.passengerQueue.length);
    setWaveInfo({ current: engine.waveIndex + 1, total: engine.totalWaves });
    setVipMode(engine.vipModeActive);
    setPhase(engine.phase);

    if (engine.phase === 'won') {
      flushPendingPassengers();
      soundService.playWin();
      setWinDoubleClaimed(false);
      setModal('win');
      const reward = engine.level.rewardCoins;
      persistProgress((p) => {
        const nextHighest = Math.max(p.highestLevel, Math.min(engine.level.id + 1, MAX_LEVEL));
        leaderboardService.submitScore(nextHighest, p.totalPassengersCollected);
        return {
          ...p,
          coins: p.coins + reward,
          highestLevel: nextHighest,
          levelsCompletedSinceAd: p.levelsCompletedSinceAd + 1,
        };
      });
    } else if (engine.phase === 'stuck') {
      flushPendingPassengers();
      setModal('stuck');
    }
  }, [flushPendingPassengers, persistProgress]);

  const pumpBoarding = useCallback(() => {
    const engine = engineRef.current;
    const scene = sceneRef.current;
    if (!engine || !scene || boardingBusyRef.current) return;

    const eligibleByDock = scene.getEligibleBeltSlotsByDock();
    const batch = engine.stepBoardingBatch(undefined, eligibleByDock);
    if (batch.length === 0) {
      boardingStreakRef.current = 0;
      flushPendingPassengers();
      syncUiFromEngine();
      return;
    }

    boardingBusyRef.current = true;
    pendingPassengersRef.current += batch.length;
    scene.syncPassengers(engine);
    setQueueCount(engine.passengerQueue.length);

    // Rapid one-by-one stream within each atomic 4-passenger row (30ms stagger -> ~33 pax/sec, zero stacking & zero 1–2 stragglers!)
    const staggerSec = 0.03;
    const batchCooldownMs = Math.max(60, Math.round(batch.length * staggerSec * 1000));
    setTimeout(() => {
      boardingBusyRef.current = false;
      pumpBoarding();
    }, batchCooldownMs);

    batch.forEach((ev, idx) => {
      scene.animatePassengerBoarding(
        ev.passengerColor,
        ev.dockSlotIndex,
        ev.beltSlotIndex,
        () => {
          boardingStreakRef.current += 1;
          soundService.playBoard(boardingStreakRef.current);
          const targetVehicle = engine.getVehicle(ev.vehicleId);
          scene.pulseDockedVehicle(
            ev.vehicleId,
            ev.boardedCount ?? targetVehicle?.boardedCount ?? 0
          );

          if (ev.vehicleFull) {
            flushPendingPassengers();
            soundService.playDepart();
            scene.animateVehicleDeparture(ev.vehicleId, ev.dockSlotIndex);
          }
        },
        0.14,
        idx * staggerSec
      );
    });
  }, [flushPendingPassengers, syncUiFromEngine]);

  const startLevel = useCallback(
    (levelId: number) => {
      const level = getLevelById(levelId);
      const engine = engineRef.current;
      const scene = sceneRef.current;
      boardingBusyRef.current = false;
      boardingStreakRef.current = 0;

      if (engine) {
        engine.boosters = { ...progressRef.current.boosters };
        engine.reset(level);
      }
      if (scene && engine) {
        const resolvedVariant = resolveLoopPathVariant(
          level.id,
          progressRef.current.loopVariant
        );
        scene.loadLevel(engine, resolvedVariant);
      }

      setModal(null);
      setPendingSlotIndex(null);
      setWinDoubleClaimed(false);
      setVipMode(false);
      setPhase('playing');
      setScreen('game');
      setQueueCount(engine ? engine.passengerQueue.length : 0);
      setWaveInfo({
        current: engine ? engine.waveIndex + 1 : 1,
        total: engine ? engine.totalWaves : 1,
      });

      persistProgress((p) => ({
        ...p,
        currentLevel: level.id,
      }));
    },
    [persistProgress]
  );

  // Load saved progress & init monetization
  useEffect(() => {
    let mounted = true;
    (async () => {
      const saved = await loadProgress();
      if (!mounted) return;
      soundService.soundEnabled = saved.soundEnabled;
      soundService.hapticsEnabled = saved.hapticsEnabled;
      setProgress(saved);
      setLoaded(true);
      await monetizationService.init();
    })();
    return () => {
      mounted = false;
    };
  }, []);

  // Mount Three.js scene once progress is loaded
  useEffect(() => {
    if (!loaded || !canvasHostRef.current) return;

    const initialLevel = getLevelById(progressRef.current.currentLevel);
    const engine = new GameEngine(initialLevel, progressRef.current.boosters);
    engineRef.current = engine;

    const scene = new GameScene(canvasHostRef.current, {
      onVehicleTap: (vehicleId: string) => {
        const eng = engineRef.current;
        const sc = sceneRef.current;
        if (!eng || !sc) return;

        const res = eng.tapVehicle(vehicleId);
        if (res.action === 'escaped' && res.dockSlotIndex !== undefined && res.escapeCheck) {
          soundService.playEscape();
          if (res.usedVip) {
            persistProgress((p) => ({ ...p, boosters: { ...eng.boosters } }));
            sc.setVipModeHighlight(false);
          }
          setVipMode(eng.vipModeActive);
          sc.animateVehicleEscape(
            vehicleId,
            res.escapeCheck.waypoints,
            res.dockSlotIndex,
            Boolean(res.usedVip)
          );
          if (res.revealedMysteryIds && res.revealedMysteryIds.length > 0) {
            sc.animateMysteryReveals(eng, res.revealedMysteryIds);
          }
          if (eng.advanceWaveIfReady()) {
            sc.spawnNewVehicles(eng);
            setWaveInfo({ current: eng.waveIndex + 1, total: eng.totalWaves });
          }
        } else if (res.action === 'blocked' && res.escapeCheck) {
          soundService.playBlocked();
          const v = eng.getVehicle(vehicleId);
          if (v) {
            sc.animateVehicleBlocked(
              vehicleId,
              v.angle,
              res.escapeCheck.hitDistance,
              res.escapeCheck.blockedById
            );
          }
        } else if (res.action === 'no_slot') {
          soundService.playBlocked();
          eng.evaluateWinOrStuck();
          syncUiFromEngine();
        }
      },
      onLockedSlotTap: (slotIndex: number) => {
        setPendingSlotIndex(slotIndex);
        setModal('unlock_slot');
      },
      onVehicleArrived: (vehicleId: string) => {
        const eng = engineRef.current;
        if (!eng) return;
        eng.completeVehicleArrival(vehicleId);
        pumpBoarding();
      },
      onVehicleDeparted: (vehicleId: string) => {
        const eng = engineRef.current;
        if (!eng) return;
        eng.completeVehicleDeparture(vehicleId);
        pumpBoarding();
      },
      onBeltGapRefilled: () => {
        pumpBoarding();
      },
      onBoardingOpportunity: () => {
        pumpBoarding();
      },
    });

    sceneRef.current = scene;
    scene.setColorblindMode(progressRef.current.colorblindMode, engine);
    scene.loadLevel(
      engine,
      resolveLoopPathVariant(initialLevel.id, progressRef.current.loopVariant)
    );
    setQueueCount(engine.passengerQueue.length);
    setWaveInfo({ current: engine.waveIndex + 1, total: engine.totalWaves });
    setPhase(engine.phase);
    setSceneReady(true);

    return () => {
      scene.dispose();
      sceneRef.current = null;
      setSceneReady(false);
    };
  }, [loaded, persistProgress, pumpBoarding, syncUiFromEngine]);

  const handleBoosterClick = async (type: BoosterType) => {
    const engine = engineRef.current;
    const scene = sceneRef.current;
    if (!engine || !scene) return;

    if (!engine.isBoosterUnlocked(type)) {
      soundService.playBlocked();
      return;
    }

    // If out of charges, offer a quick rewarded ad for +1 charge!
    if (engine.boosters[type] <= 0) {
      const ok = await monetizationService.showRewardedAd();
      if (ok) {
        engine.boosters[type] += 1;
        persistProgress((p) => ({ ...p, boosters: { ...engine.boosters } }));
        showToast(t('toast.adRewarded'));
      }
      return;
    }

    if (type === 'vip') {
      const res = engine.activateVipMode();
      if (res.success) {
        soundService.playBooster();
        setVipMode(engine.vipModeActive);
        scene.setVipModeHighlight(engine.vipModeActive);
      } else {
        soundService.playBlocked();
      }
      return;
    }

    if (type === 'arrange') {
      const res = engine.useArrangeBooster();
      if (res.success) {
        soundService.playBooster();
        persistProgress((p) => ({ ...p, boosters: { ...engine.boosters } }));
        scene.syncPassengers(engine, true);
        scene.triggerArrangeWave(engine);
        setModal(null);
        pumpBoarding();
      } else {
        soundService.playBlocked();
      }
      return;
    }

    if (type === 'jumble') {
      const res = engine.useJumbleBooster();
      if (res.success) {
        soundService.playBooster();
        persistProgress((p) => ({ ...p, boosters: { ...engine.boosters } }));
        scene.refreshVehicleColors(engine, true);
      } else {
        soundService.playBlocked();
      }
    }
  };

  const handleUnlockExtraSlot = async (viaAd: boolean) => {
    const engine = engineRef.current;
    const scene = sceneRef.current;
    if (!engine || !scene) return;

    if (viaAd) {
      const rewarded = await monetizationService.showRewardedAd();
      if (!rewarded) return;
      showToast(t('toast.adRewarded'));
    } else {
      if (progress.coins < SLOT_UNLOCK_COIN_COST) {
        showToast(t('toast.notEnoughCoins'));
        return;
      }
      persistProgress((p) => ({ ...p, coins: p.coins - SLOT_UNLOCK_COIN_COST }));
    }

    const unlocked = engine.unlockExtraSlot(pendingSlotIndex ?? undefined);
    if (unlocked) {
      soundService.playBooster();
      scene.rebuildDockSlots(engine);
      setPhase('playing');
      setModal(null);
      setPendingSlotIndex(null);
    }
  };

  const handleNextLevel = async () => {
    const engine = engineRef.current;
    const nextId = engine ? (engine.level.id >= MAX_LEVEL ? 1 : engine.level.id + 1) : 1;

    const showed = await monetizationService.showInterstitialIfEligible(
      progressRef.current.adsRemoved,
      progressRef.current.currentLevel,
      progressRef.current.levelsCompletedSinceAd
    );
    if (showed) {
      persistProgress((p) => ({ ...p, levelsCompletedSinceAd: 0 }));
    }

    startLevel(nextId);
  };

  const handleDoubleWinCoins = async () => {
    if (winDoubleClaimed || !engineRef.current) return;
    const ok = await monetizationService.showRewardedAd();
    if (!ok) return;
    const bonus = engineRef.current.level.rewardCoins;
    setWinDoubleClaimed(true);
    persistProgress((p) => ({ ...p, coins: p.coins + bonus }));
    showToast(t('toast.adRewarded'));
  };

  const handlePurchase = async (productId: IapProductId) => {
    const prod = SHOP_CATALOG.find((p) => p.id === productId);
    if (!prod) return;
    const ok = await monetizationService.purchaseProduct(productId);
    if (!ok) return;

    soundService.playWin();
    persistProgress((p) => {
      const nextBoosters = {
        vip: p.boosters.vip + (prod.boosters?.vip ?? 0),
        arrange: p.boosters.arrange + (prod.boosters?.arrange ?? 0),
        jumble: p.boosters.jumble + (prod.boosters?.jumble ?? 0),
      };
      if (engineRef.current) {
        engineRef.current.boosters = { ...nextBoosters };
      }
      return {
        ...p,
        coins: p.coins + (prod.coins ?? 0),
        adsRemoved: p.adsRemoved || Boolean(prod.removesAds),
        boosters: nextBoosters,
      };
    });
    showToast(t('toast.purchased'));
  };

  const handleFreeCoinsAd = async () => {
    const ok = await monetizationService.showRewardedAd();
    if (!ok) return;
    persistProgress((p) => ({ ...p, coins: p.coins + 100 }));
    showToast(t('toast.adRewarded'));
  };

  const handleWheelReward = useCallback(
    (reward: WheelReward, usedFreeSpin: boolean) => {
      const todayKey = getTodayDateKey();
      persistProgress((p) => {
        const nextBoosters = {
          vip: p.boosters.vip + (reward.boosters?.vip ?? 0),
          arrange: p.boosters.arrange + (reward.boosters?.arrange ?? 0),
          jumble: p.boosters.jumble + (reward.boosters?.jumble ?? 0),
        };
        if (engineRef.current) {
          engineRef.current.boosters = { ...nextBoosters };
        }
        return {
          ...p,
          coins: p.coins + (reward.coins ?? 0),
          boosters: nextBoosters,
          lastFreeSpinDate: usedFreeSpin ? todayKey : p.lastFreeSpinDate,
        };
      });
      showToast(
        formatWheelRewardLabel(resolveLanguage(progressRef.current.language), reward)
      );
    },
    [persistProgress, showToast]
  );

  const handleUpdateProfile = useCallback(
    (playerName: string, avatarId: string) => {
      persistProgress((p) => ({
        ...p,
        playerName,
        avatarId,
      }));
    },
    [persistProgress]
  );

  const hasFreeSpin = progress.lastFreeSpinDate !== getTodayDateKey();

  const handleToggleColorblind = () => {
    const next = !progress.colorblindMode;
    persistProgress((p) => ({ ...p, colorblindMode: next }));
    if (sceneRef.current && engineRef.current) {
      sceneRef.current.setColorblindMode(next, engineRef.current);
    }
  };

  const currentLevelId = progress.currentLevel;
  const currentLevelDef = getLevelById(currentLevelId);

  return (
    <div className="game-shell">
      <div ref={canvasHostRef} className="canvas-host" />

      {screen === 'splash' && (
        <SplashScreen
          isReady={sceneReady}
          lang={effectiveLang}
          onComplete={() => setScreen('menu')}
        />
      )}

      {(screen === 'splash' || screen === 'menu') && (
        <MainMenu
          lang={effectiveLang}
          currentLevel={currentLevelId}
          highestLevel={progress.highestLevel}
          coins={progress.coins}
          adsRemoved={progress.adsRemoved}
          playerName={progress.playerName}
          avatarId={progress.avatarId}
          totalPassengersCollected={progress.totalPassengersCollected}
          hasFreeSpin={hasFreeSpin}
          interactive={screen === 'menu'}
          onPlay={() => {
            soundService.playBooster();
            setScreen('game');
          }}
          onOpenWheel={() => setModal('wheel')}
          onOpenProfile={() => setModal('profile')}
          onOpenSettings={() => setModal('pause')}
          onFreeCoinsAd={handleFreeCoinsAd}
          onPurchase={handlePurchase}
        />
      )}

      {/* Toast Notification */}
      {toast && <div className="toast">{toast}</div>}

      {screen === 'game' && (
        <>
          {/* Top HUD: clean minimal level title */}
          <header className="hud-top">
            <button
              className="level-title-clean"
              onClick={() => setModal('levels')}
            >
              {t('hud.level', { n: currentLevelId })}
            </button>
          </header>

          {/* VIP Active Banner */}
          {vipMode && (
            <div className="vip-banner">
              <Crown size={18} />
              <span>{t('hud.vipPrompt')}</span>
              <button
                className="vip-cancel-btn"
                onClick={() => {
                  if (engineRef.current) engineRef.current.vipModeActive = false;
                  sceneRef.current?.setVipModeHighlight(false);
                  setVipMode(false);
                }}
              >
                {t('hud.cancel')}
              </button>
            </div>
          )}

          {/* Bottom-Left Restart Button */}
          <button
            className="icon-circle-btn corner-action-btn left"
            aria-label={t('modal.restart')}
            onClick={() => startLevel(currentLevelId)}
          >
            <RotateCcw size={16} strokeWidth={2.8} />
          </button>

          {/* Bottom Booster Bar */}
          <nav className="booster-bar">
            {(['vip', 'arrange', 'jumble'] as BoosterType[]).map((type) => {
              const unlocked = currentLevelId >= BOOSTER_UNLOCK_LEVELS[type];
              const count = progress.boosters[type];
              const isActive = type === 'vip' && vipMode;

              return (
                <button
                  key={type}
                  className={`booster-btn ${type} ${!unlocked ? 'locked' : ''} ${
                    isActive ? 'active' : ''
                  }`}
                  disabled={!unlocked}
                  onClick={() => handleBoosterClick(type)}
                >
                  {unlocked ? (
                    <span className={`booster-badge ${count <= 0 ? 'ad' : ''}`}>
                      {count > 0 ? count : t('booster.adBadge')}
                    </span>
                  ) : null}

                  {!unlocked ? (
                    <Lock size={14} />
                  ) : type === 'vip' ? (
                    <Crown size={15} />
                  ) : type === 'arrange' ? (
                    <ArrowDownUp size={15} />
                  ) : (
                    <Shuffle size={15} />
                  )}

                  <span>
                    {unlocked
                      ? t(`booster.${type}`)
                      : t('booster.unlockAt', { n: BOOSTER_UNLOCK_LEVELS[type] })}
                  </span>
                </button>
              );
            })}
          </nav>

          {/* Bottom-Right Settings Button */}
          <button
            className="icon-circle-btn corner-action-btn right"
            aria-label={t('modal.settings')}
            onClick={() => setModal('pause')}
          >
            <Settings size={17} strokeWidth={2.4} />
          </button>
        </>
      )}

      {/* Pause & Settings Modal */}
      {modal === 'pause' && (
        <div className="modal-backdrop" onClick={() => setModal(null)}>
          <div
            className="modal-card settings-modal-card"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header">
              <h2 className="modal-title">{t('modal.settings')}</h2>
              <button className="modal-close" onClick={() => setModal(null)}>
                <X size={20} />
              </button>
            </div>

            <div className="stack">
              {screen === 'game' && (
                <div className="pause-stats">
                  <button className="coin-pill" onClick={() => setModal('shop')}>
                    <Coins size={14} />
                    <span>{progress.coins}</span>
                    <ShoppingBag size={12} />
                  </button>
                  <div className="queue-pill">
                    {t('hud.passengers')}: {queueCount}
                    {waveInfo.total > 1 ? ` (${waveInfo.current}/${waveInfo.total})` : ''}
                  </div>
                </div>
              )}
              <div className="setting-row">
                <span>{t('settings.sound')}</span>
                <button
                  className={`toggle-pill ${progress.soundEnabled ? 'on' : 'off'}`}
                  onClick={() => {
                    const next = !progress.soundEnabled;
                    soundService.soundEnabled = next;
                    persistProgress((p) => ({ ...p, soundEnabled: next }));
                  }}
                >
                  {progress.soundEnabled ? t('settings.on') : t('settings.off')}
                </button>
              </div>

              <div className="setting-row">
                <span>{t('settings.haptics')}</span>
                <button
                  className={`toggle-pill ${progress.hapticsEnabled ? 'on' : 'off'}`}
                  onClick={() => {
                    const next = !progress.hapticsEnabled;
                    soundService.hapticsEnabled = next;
                    persistProgress((p) => ({ ...p, hapticsEnabled: next }));
                  }}
                >
                  {progress.hapticsEnabled ? t('settings.on') : t('settings.off')}
                </button>
              </div>

              <div className="setting-row">
                <span>{t('settings.colorblind')}</span>
                <button
                  className={`toggle-pill ${progress.colorblindMode ? 'on' : 'off'}`}
                  onClick={handleToggleColorblind}
                >
                  {progress.colorblindMode ? t('settings.on') : t('settings.off')}
                </button>
              </div>

              <div className="setting-row">
                <span>{t('settings.loopVariant')}</span>
                <select
                  className="lang-select"
                  value={progress.loopVariant}
                  onChange={(e) => {
                    const nextPref = e.target.value as LoopVariantPreference;
                    persistProgress((p) => ({ ...p, loopVariant: nextPref }));
                    const eng = engineRef.current;
                    const sc = sceneRef.current;
                    if (sc && eng) {
                      sc.setLoopVariant(resolveLoopPathVariant(eng.level.id, nextPref), eng);
                    }
                  }}
                >
                  {LOOP_PATH_VARIANT_IDS.map((vid) => (
                    <option key={vid} value={vid}>
                      {t(LOOP_PATH_VARIANTS[vid].labelKey)}
                    </option>
                  ))}
                  <option value="auto">{t('loopVariant.auto')}</option>
                </select>
              </div>

              <div className="setting-row">
                <span>{t('settings.language')}</span>
                <select
                  className="lang-select"
                  value={progress.language}
                  onChange={(e) =>
                    persistProgress((p) => ({
                      ...p,
                      language: e.target.value as LanguagePreference,
                    }))
                  }
                >
                  <option value="auto">{t('settings.languageAuto')}</option>
                  {SUPPORTED_LANGS.map((code) => (
                    <option key={code} value={code}>
                      {LANGUAGE_LABELS[code]}
                    </option>
                  ))}
                </select>
              </div>

              {screen === 'game' && (
                <>
                  <button className="btn-primary" onClick={() => setModal(null)}>
                    <Play size={18} />
                    {t('modal.resume')}
                  </button>

                  <button
                    className="btn-secondary"
                    onClick={() => startLevel(currentLevelId)}
                  >
                    <RotateCcw size={18} />
                    {t('modal.restart')}
                  </button>

                  <button
                    className="btn-secondary"
                    onClick={() => {
                      flushPendingPassengers();
                      setModal(null);
                      setScreen('menu');
                    }}
                  >
                    <Home size={18} />
                    {t('menu.home')}
                  </button>
                </>
              )}

              <button
                className="btn-secondary"
                onClick={async () => {
                  const res = await monetizationService.restorePurchases();
                  if (res.adsRemoved) {
                    persistProgress((p) => ({ ...p, adsRemoved: true }));
                  }
                  showToast(t('settings.restored'));
                }}
              >
                {t('settings.restore')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Unlock Extra '+' Slot Modal */}
      {modal === 'unlock_slot' && (
        <div className="modal-backdrop" onClick={() => setModal(null)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h2 className="modal-title">{t('slot.unlockTitle')}</h2>
              <button className="modal-close" onClick={() => setModal(null)}>
                <X size={20} />
              </button>
            </div>
            <p style={{ marginTop: 0, color: '#475569', fontWeight: 600 }}>
              {t('slot.unlockDesc')}
            </p>
            <div className="stack">
              <button className="btn-ad" onClick={() => handleUnlockExtraSlot(true)}>
                <Video size={18} />
                {t('slot.watchAdFree')}
              </button>
              <button className="btn-primary" onClick={() => handleUnlockExtraSlot(false)}>
                <Coins size={18} />
                {t('slot.payCoins', { cost: SLOT_UNLOCK_COIN_COST })}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Win Modal */}
      {modal === 'win' && phase === 'won' && (
        <div className="modal-backdrop">
          <div className="modal-card" style={{ textAlign: 'center' }}>
            <Trophy size={56} color="#f59e0b" style={{ margin: '0 auto 8px' }} />
            <h2 className="modal-title" style={{ marginBottom: 6 }}>
              {t('win.title')}
            </h2>
            <p style={{ fontSize: 18, fontWeight: 900, color: '#d97706', margin: '0 0 18px' }}>
              {t('win.reward', { coins: currentLevelDef.rewardCoins })}
            </p>
            <div className="stack">
              {!winDoubleClaimed && (
                <button className="btn-ad" onClick={handleDoubleWinCoins}>
                  <Video size={18} />
                  {t('win.doubleAd', { coins: currentLevelDef.rewardCoins * 2 })}
                </button>
              )}
              <button className="btn-primary" onClick={handleNextLevel}>
                {t('win.next')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Stuck / Dock Full Modal */}
      {modal === 'stuck' && phase === 'stuck' && (
        <div className="modal-backdrop">
          <div className="modal-card" style={{ textAlign: 'center' }}>
            <h2 className="modal-title" style={{ marginBottom: 6 }}>
              {t('stuck.title')}
            </h2>
            <p style={{ color: '#475569', fontWeight: 600, margin: '0 0 16px' }}>
              {t('stuck.subtitle')}
            </p>
            <div className="stack">
              <button className="btn-ad" onClick={() => handleUnlockExtraSlot(true)}>
                <Video size={18} />
                {t('stuck.unlockSlotAd')}
              </button>
              <button className="btn-primary" onClick={() => handleUnlockExtraSlot(false)}>
                <Coins size={18} />
                {t('stuck.unlockSlotCoins', { cost: SLOT_UNLOCK_COIN_COST })}
              </button>
              <button className="btn-danger" onClick={() => startLevel(currentLevelId)}>
                <RotateCcw size={18} />
                {t('stuck.tryAgain')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Shop Modal */}
      {modal === 'shop' && (
        <div className="modal-backdrop" onClick={() => setModal(null)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h2 className="modal-title">{t('shop.title')}</h2>
              <button className="modal-close" onClick={() => setModal(null)}>
                <X size={20} />
              </button>
            </div>
            <div className="stack">
              <button className="btn-ad" onClick={handleFreeCoinsAd}>
                <Video size={18} />
                {t('shop.freeCoinsAd')}
              </button>

              {SHOP_CATALOG.map((item) => {
                const isOwned = Boolean(item.removesAds && progress.adsRemoved && item.id === 'remove_ads');
                const titleKey =
                  item.id === 'starter_pack'
                    ? 'shop.starterPack'
                    : item.id === 'remove_ads'
                      ? 'shop.removeAds'
                      : item.id === 'booster_bundle'
                        ? 'shop.boosterPack'
                        : item.id === 'coins_small'
                          ? 'shop.coinsSmall'
                          : 'shop.coinsMedium';
                const descKey =
                  item.id === 'starter_pack'
                    ? 'shop.starterPackDesc'
                    : item.id === 'remove_ads'
                      ? 'shop.removeAdsDesc'
                      : item.id === 'booster_bundle'
                        ? 'shop.boosterPackDesc'
                        : '';

                return (
                  <div key={item.id} className="shop-item">
                    <div className="shop-item-info">
                      <span className="shop-item-title">{t(titleKey)}</span>
                      {descKey && (
                        <span className="shop-item-desc">{t(descKey)}</span>
                      )}
                    </div>
                    <button
                      className={`price-btn ${isOwned ? 'owned' : ''}`}
                      disabled={isOwned}
                      onClick={() => handlePurchase(item.id)}
                    >
                      {isOwned ? t('shop.owned') : item.priceLabel}
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Profile Modal */}
      {modal === 'profile' && (
        <ProfileModal
          lang={effectiveLang}
          playerName={progress.playerName}
          avatarId={progress.avatarId}
          firstPlayedDate={progress.firstPlayedDate}
          totalPassengersCollected={progress.totalPassengersCollected}
          currentLevel={currentLevelId}
          onUpdateProfile={handleUpdateProfile}
          onClose={() => setModal(null)}
        />
      )}

      {/* Lucky Spin Wheel Modal */}
      {modal === 'wheel' && (
        <SpinWheelModal
          lang={effectiveLang}
          hasFreeSpin={hasFreeSpin}
          onClose={() => setModal(null)}
          onRequestAdSpin={() => monetizationService.showRewardedAd()}
          onRewardWon={handleWheelReward}
        />
      )}

      {/* Level Selector Modal */}
      {modal === 'levels' && (
        <div className="modal-backdrop" onClick={() => setModal(null)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h2 className="modal-title">{t('modal.levels')}</h2>
              <button className="modal-close" onClick={() => setModal(null)}>
                <X size={20} />
              </button>
            </div>
            <div className="level-grid">
              {Array.from({ length: MAX_LEVEL }, (_, idx) => {
                const lvId = idx + 1;
                const passengers = getTargetPassengersForLevel(lvId);
                return (
                  <button
                    key={lvId}
                    className={`level-cell ${lvId === currentLevelId ? 'current' : ''}`}
                    onClick={() => startLevel(lvId)}
                  >
                    <span>{lvId}</span>
                    <span className="level-tag">{passengers}p</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
