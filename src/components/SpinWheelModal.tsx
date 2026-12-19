import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowDownUp,
  Coins,
  Crown,
  Gift,
  Shuffle,
  Sparkles,
  Video,
  X,
} from 'lucide-react';
import { soundService } from '../audio/soundService';
import { BoosterType } from '../engine/types';
import { SupportedLang, translate } from '../services/i18n';

export interface WheelReward {
  id: string;
  labelShort: string;
  subLabel?: string;
  color: string;
  accent: string;
  weight: number;
  coins?: number;
  boosters?: Partial<Record<BoosterType, number>>;
  isJackpot?: boolean;
  icon: 'coins' | 'vip' | 'arrange' | 'jumble' | 'jackpot';
}

export const WHEEL_REWARDS: WheelReward[] = [
  {
    id: 'coins_50',
    labelShort: '+50',
    color: '#f59e0b',
    accent: '#fef3c7',
    weight: 24,
    coins: 50,
    icon: 'coins',
  },
  {
    id: 'booster_arrange',
    labelShort: '+1',
    color: '#0ea5e9',
    accent: '#e0f2fe',
    weight: 14,
    boosters: { arrange: 1 },
    icon: 'arrange',
  },
  {
    id: 'coins_100',
    labelShort: '+100',
    color: '#f97316',
    accent: '#ffedd5',
    weight: 20,
    coins: 100,
    icon: 'coins',
  },
  {
    id: 'booster_jumble',
    labelShort: '+1',
    color: '#10b981',
    accent: '#d1fae5',
    weight: 14,
    boosters: { jumble: 1 },
    icon: 'jumble',
  },
  {
    id: 'coins_150',
    labelShort: '+150',
    color: '#8b5cf6',
    accent: '#ede9fe',
    weight: 12,
    coins: 150,
    icon: 'coins',
  },
  {
    id: 'booster_vip',
    labelShort: '+1',
    color: '#ec4899',
    accent: '#fce7f3',
    weight: 9,
    boosters: { vip: 1 },
    icon: 'vip',
  },
  {
    id: 'coins_250',
    labelShort: '+250',
    color: '#eab308',
    accent: '#fef9c3',
    weight: 5,
    coins: 250,
    icon: 'coins',
  },
  {
    id: 'jackpot',
    labelShort: '300+',
    color: '#ef4444',
    accent: '#fee2e2',
    weight: 2,
    coins: 300,
    boosters: { vip: 1, arrange: 1, jumble: 1 },
    isJackpot: true,
    icon: 'jackpot',
  },
];

const SLICE_COUNT = WHEEL_REWARDS.length;
const SLICE_DEG = 360 / SLICE_COUNT;
const SPIN_DURATION_MS = 4300;
const WHEEL_RADIUS = 132;
const CENTER = 150;
const BULB_COUNT = 16;

function polarToCartesian(cx: number, cy: number, r: number, angleDeg: number) {
  const rad = (angleDeg * Math.PI) / 180;
  return {
    x: cx + r * Math.cos(rad),
    y: cy + r * Math.sin(rad),
  };
}

function describeSlice(index: number): string {
  const startDeg = index * SLICE_DEG - SLICE_DEG / 2 - 90;
  const endDeg = index * SLICE_DEG + SLICE_DEG / 2 - 90;
  const start = polarToCartesian(CENTER, CENTER, WHEEL_RADIUS, startDeg);
  const end = polarToCartesian(CENTER, CENTER, WHEEL_RADIUS, endDeg);
  return `M ${CENTER} ${CENTER} L ${start.x.toFixed(2)} ${start.y.toFixed(2)} A ${WHEEL_RADIUS} ${WHEEL_RADIUS} 0 0 1 ${end.x.toFixed(2)} ${end.y.toFixed(2)} Z`;
}

function pickWeightedSliceIndex(): number {
  const totalWeight = WHEEL_REWARDS.reduce((sum, r) => sum + r.weight, 0);
  let roll = Math.random() * totalWeight;
  for (let i = 0; i < WHEEL_REWARDS.length; i++) {
    roll -= WHEEL_REWARDS[i].weight;
    if (roll <= 0) return i;
  }
  return 0;
}

export function formatWheelRewardLabel(lang: SupportedLang, reward: WheelReward): string {
  if (reward.isJackpot) {
    return translate(lang, 'wheel.rewardJackpotDesc');
  }
  if (reward.coins) {
    return translate(lang, 'wheel.rewardCoins', { n: reward.coins });
  }
  if (reward.boosters?.vip) {
    return translate(lang, 'wheel.rewardVip', { n: reward.boosters.vip });
  }
  if (reward.boosters?.arrange) {
    return translate(lang, 'wheel.rewardArrange', { n: reward.boosters.arrange });
  }
  if (reward.boosters?.jumble) {
    return translate(lang, 'wheel.rewardJumble', { n: reward.boosters.jumble });
  }
  return reward.labelShort;
}

function getSliceBadgeText(lang: SupportedLang, reward: WheelReward): string {
  if (reward.isJackpot) return '★';
  if (reward.coins) return reward.labelShort;
  if (reward.boosters?.vip) return `1x ${translate(lang, 'booster.vip')}`;
  if (reward.boosters?.arrange) return `1x ${translate(lang, 'booster.arrange')}`;
  if (reward.boosters?.jumble) return `1x ${translate(lang, 'booster.jumble')}`;
  return reward.labelShort;
}

interface SpinWheelModalProps {
  lang: SupportedLang;
  hasFreeSpin: boolean;
  onClose: () => void;
  onRequestAdSpin: () => Promise<boolean>;
  onRewardWon: (reward: WheelReward, usedFreeSpin: boolean) => void;
}

export const SpinWheelModal: React.FC<SpinWheelModalProps> = ({
  lang,
  hasFreeSpin,
  onClose,
  onRequestAdSpin,
  onRewardWon,
}) => {
  const [rotation, setRotation] = useState(0);
  const [spinning, setSpinning] = useState(false);
  const [adLoading, setAdLoading] = useState(false);
  const [pointerKick, setPointerKick] = useState(false);
  const [wonReward, setWonReward] = useState<WheelReward | null>(null);

  const rotationRef = useRef(0);
  const rafRef = useRef<number | null>(null);
  const kickTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      if (kickTimerRef.current !== null) window.clearTimeout(kickTimerRef.current);
    };
  }, []);

  const triggerSpin = (usedFreeSpin: boolean) => {
    if (spinning) return;
    setWonReward(null);
    setSpinning(true);

    const targetIndex = pickWeightedSliceIndex();
    const reward = WHEEL_REWARDS[targetIndex];

    const startAngle = rotationRef.current;
    const currentMod = ((startAngle % 360) + 360) % 360;
    const targetMod = (360 - targetIndex * SLICE_DEG) % 360;
    const deltaToTarget = (targetMod - currentMod + 360) % 360;
    const jitter = (Math.random() - 0.5) * (SLICE_DEG * 0.58);
    const fullSpins = (5 + Math.floor(Math.random() * 2)) * 360;
    const endAngle = startAngle + fullSpins + deltaToTarget + jitter;

    const startTime = performance.now();
    let lastPeg = Math.floor((startAngle + SLICE_DEG / 2) / SLICE_DEG);

    const step = (now: number) => {
      const elapsed = now - startTime;
      const t = Math.min(elapsed / SPIN_DURATION_MS, 1);
      // Smooth ease-out quartic curve for realistic wheel deceleration
      const eased = 1 - Math.pow(1 - t, 4);
      const currentAngle = startAngle + (endAngle - startAngle) * eased;

      rotationRef.current = currentAngle;
      setRotation(currentAngle);

      const currentPeg = Math.floor((currentAngle + SLICE_DEG / 2) / SLICE_DEG);
      if (currentPeg !== lastPeg) {
        lastPeg = currentPeg;
        soundService.playWheelTick();
        setPointerKick(true);
        if (kickTimerRef.current !== null) window.clearTimeout(kickTimerRef.current);
        kickTimerRef.current = window.setTimeout(() => setPointerKick(false), 65);
      }

      if (t < 1) {
        rafRef.current = requestAnimationFrame(step);
      } else {
        rafRef.current = null;
        setSpinning(false);
        setWonReward(reward);
        soundService.playWin();
        onRewardWon(reward, usedFreeSpin);
      }
    };

    rafRef.current = requestAnimationFrame(step);
  };

  const handleSpinClick = async () => {
    if (spinning || adLoading) return;
    if (hasFreeSpin) {
      triggerSpin(true);
      return;
    }
    setAdLoading(true);
    try {
      const ok = await onRequestAdSpin();
      if (ok) {
        triggerSpin(false);
      }
    } finally {
      setAdLoading(false);
    }
  };

  const renderRewardIcon = (reward: WheelReward, size = 28) => {
    switch (reward.icon) {
      case 'coins':
        return <Coins size={size} strokeWidth={2.4} />;
      case 'vip':
        return <Crown size={size} strokeWidth={2.4} />;
      case 'arrange':
        return <ArrowDownUp size={size} strokeWidth={2.4} />;
      case 'jumble':
        return <Shuffle size={size} strokeWidth={2.4} />;
      case 'jackpot':
        return <Gift size={size} strokeWidth={2.4} />;
    }
  };

  return (
    <div
      className="modal-backdrop"
      onClick={() => {
        if (!spinning && !adLoading) onClose();
      }}
    >
      <div
        className="modal-card wheel-modal-card"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <h2 className="modal-title wheel-modal-title">
            <Sparkles size={20} className="wheel-title-icon" />
            <span>{translate(lang, 'wheel.title')}</span>
          </h2>
          <button
            className="modal-close"
            onClick={onClose}
            disabled={spinning || adLoading}
            aria-label="Close"
          >
            <X size={20} />
          </button>
        </div>

        <p className="wheel-subtitle">{translate(lang, 'wheel.subtitle')}</p>

        {/* Wheel Stage */}
        <div className="wheel-stage">
          {/* Top Pointer */}
          <div className={`wheel-pointer ${pointerKick ? 'kick' : ''}`} aria-hidden="true">
            <svg width="34" height="38" viewBox="0 0 34 38">
              <defs>
                <linearGradient id="pointerGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#fde047" />
                  <stop offset="100%" stopColor="#ea580c" />
                </linearGradient>
              </defs>
              <path
                d="M17 36 L4 10 C2 5 6 2 11 2 L23 2 C28 2 32 5 30 10 Z"
                fill="url(#pointerGrad)"
                stroke="#ffffff"
                strokeWidth="3"
                strokeLinejoin="round"
              />
              <circle cx="17" cy="11" r="4" fill="#ffffff" />
            </svg>
          </div>

          {/* Outer Decorative Frame + Rotating SVG */}
          <div className={`wheel-frame ${spinning ? 'is-spinning' : ''}`}>
            <svg viewBox="0 0 300 300" className="wheel-svg">
              <defs>
                <radialGradient id="wheelRimGrad" cx="50%" cy="50%" r="50%">
                  <stop offset="86%" stopColor="#f59e0b" />
                  <stop offset="96%" stopColor="#d97706" />
                  <stop offset="100%" stopColor="#92400e" />
                </radialGradient>
                <radialGradient id="wheelHubGrad" cx="35%" cy="30%" r="70%">
                  <stop offset="0%" stopColor="#fffbeb" />
                  <stop offset="55%" stopColor="#fbbf24" />
                  <stop offset="100%" stopColor="#d97706" />
                </radialGradient>
              </defs>

              {/* Golden Outer Rim */}
              <circle cx={CENTER} cy={CENTER} r="148" fill="url(#wheelRimGrad)" />
              <circle
                cx={CENTER}
                cy={CENTER}
                r="134"
                fill="#0f172a"
                stroke="#fef08a"
                strokeWidth="2"
              />

              {/* Rotating Slices Group */}
              <g transform={`rotate(${rotation} ${CENTER} ${CENTER})`}>
                {WHEEL_REWARDS.map((reward, i) => {
                  const midAngle = i * SLICE_DEG;
                  const labelPos = polarToCartesian(CENTER, CENTER, 86, midAngle - 90);
                  const subPos = polarToCartesian(CENTER, CENTER, 108, midAngle - 90);
                  const badgeText = getSliceBadgeText(lang, reward);
                  const isCoin = Boolean(reward.coins) && !reward.isJackpot;

                  return (
                    <g key={reward.id}>
                      <path
                        d={describeSlice(i)}
                        fill={reward.color}
                        stroke="#ffffff"
                        strokeWidth="2.4"
                      />
                      {/* Subtle inner highlight wedge */}
                      <g
                        transform={`rotate(${midAngle} ${labelPos.x} ${labelPos.y})`}
                      >
                        <text
                          x={labelPos.x}
                          y={labelPos.y + 4}
                          textAnchor="middle"
                          fill="#ffffff"
                          fontSize={reward.isJackpot ? '20' : isCoin ? '16' : '12'}
                          fontWeight="900"
                          style={{
                            textShadow: '0 1px 3px rgba(15, 23, 42, 0.45)',
                          }}
                        >
                          {badgeText}
                        </text>
                      </g>
                      <g
                        transform={`rotate(${midAngle} ${subPos.x} ${subPos.y})`}
                      >
                        <text
                          x={subPos.x}
                          y={subPos.y + 3}
                          textAnchor="middle"
                          fill={reward.accent}
                          fontSize="9.5"
                          fontWeight="800"
                        >
                          {reward.isJackpot
                            ? translate(lang, 'wheel.sliceJackpot')
                            : isCoin
                              ? translate(lang, 'wheel.sliceGold')
                              : translate(lang, 'wheel.sliceBoost')}
                        </text>
                      </g>
                    </g>
                  );
                })}

                {/* Peg Pins on Slice Borders */}
                {WHEEL_REWARDS.map((_, i) => {
                  const pegDeg = i * SLICE_DEG - SLICE_DEG / 2 - 90;
                  const peg = polarToCartesian(CENTER, CENTER, WHEEL_RADIUS - 3, pegDeg);
                  return (
                    <circle
                      key={`peg-${i}`}
                      cx={peg.x}
                      cy={peg.y}
                      r="3.2"
                      fill="#ffffff"
                      stroke="#92400e"
                      strokeWidth="1.2"
                    />
                  );
                })}
              </g>

              {/* Blinking Rim Bulbs */}
              {Array.from({ length: BULB_COUNT }).map((_, i) => {
                const deg = (i * 360) / BULB_COUNT - 90;
                const pos = polarToCartesian(CENTER, CENTER, 141, deg);
                return (
                  <circle
                    key={`bulb-${i}`}
                    cx={pos.x}
                    cy={pos.y}
                    r="3.8"
                    className={`wheel-bulb ${i % 2 === 0 ? 'even' : 'odd'}`}
                  />
                );
              })}

              {/* Center Hub */}
              <circle
                cx={CENTER}
                cy={CENTER}
                r="26"
                fill="url(#wheelHubGrad)"
                stroke="#ffffff"
                strokeWidth="3.5"
              />
              <text
                x={CENTER}
                y={CENTER + 6}
                textAnchor="middle"
                fill="#78350f"
                fontSize="18"
                fontWeight="900"
              >
                ★
              </text>
            </svg>
          </div>
        </div>

        {/* Reward Reveal Banner */}
        {wonReward && !spinning && (
          <div
            className={`wheel-reward-banner ${wonReward.isJackpot ? 'jackpot' : ''}`}
            style={{ borderColor: wonReward.color }}
          >
            <div
              className="wheel-reward-icon"
              style={{ backgroundColor: wonReward.color }}
            >
              {renderRewardIcon(wonReward, 22)}
            </div>
            <div className="wheel-reward-text">
              <div className="wheel-reward-title">
                {wonReward.isJackpot
                  ? translate(lang, 'wheel.rewardJackpot')
                  : translate(lang, 'wheel.wonTitle')}
              </div>
              <div className="wheel-reward-desc">
                {formatWheelRewardLabel(lang, wonReward)}
              </div>
            </div>
          </div>
        )}

        {/* Action Button */}
        <div className="wheel-footer">
          <button
            className={hasFreeSpin ? 'btn-primary wheel-spin-btn' : 'btn-ad wheel-spin-btn'}
            onClick={handleSpinClick}
            disabled={spinning || adLoading}
          >
            {spinning ? (
              <span>{translate(lang, 'wheel.spinning')}</span>
            ) : hasFreeSpin ? (
              <>
                <Sparkles size={19} />
                <span>{translate(lang, 'wheel.spinFree')}</span>
              </>
            ) : (
              <>
                <Video size={19} />
                <span>{translate(lang, 'wheel.spinAd')}</span>
              </>
            )}
          </button>

          {!hasFreeSpin && !spinning && (
            <p className="wheel-daily-note">{translate(lang, 'wheel.dailyUsed')}</p>
          )}
        </div>
      </div>
    </div>
  );
};
