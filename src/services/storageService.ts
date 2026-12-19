import { Preferences } from '@capacitor/preferences';
import { DEFAULT_LOOP_VARIANT, LOOP_PATH_VARIANTS } from '../engine/passengerLoop';
import { BoosterType, LoopVariantPreference } from '../engine/types';
import {
  isSupportedLang,
  LanguagePreference,
  resolveLanguage,
  translate,
} from './i18n';

export interface PlayerProgress {
  currentLevel: number;
  highestLevel: number;
  coins: number;
  boosters: Record<BoosterType, number>;
  adsRemoved: boolean;
  soundEnabled: boolean;
  hapticsEnabled: boolean;
  colorblindMode: boolean;
  loopVariant: LoopVariantPreference;
  language: LanguagePreference;
  levelsCompletedSinceAd: number;
  lastFreeSpinDate: string | null;
  playerName: string;
  avatarId: string;
  firstPlayedDate: string;
  totalPassengersCollected: number;
}

function getLocalDateKey(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

const STORAGE_KEY = 'bus_loop_rush_save_v2';

export function getDefaultProgress(): PlayerProgress {
  return {
    currentLevel: 1,
    highestLevel: 1,
    coins: 200,
    boosters: { vip: 3, arrange: 3, jumble: 3 },
    adsRemoved: false,
    soundEnabled: true,
    hapticsEnabled: true,
    colorblindMode: false,
    loopVariant: DEFAULT_LOOP_VARIANT,
    language: 'auto',
    levelsCompletedSinceAd: 0,
    lastFreeSpinDate: null,
    playerName: translate(resolveLanguage('auto'), 'profile.defaultName'),
    avatarId: 'fox',
    firstPlayedDate: getLocalDateKey(),
    totalPassengersCollected: 0,
  };
}

export async function loadProgress(): Promise<PlayerProgress> {
  try {
    const { value } = await Preferences.get({ key: STORAGE_KEY });
    if (!value) return getDefaultProgress();
    const parsed = JSON.parse(value) as Partial<PlayerProgress>;
    const rawVariant = parsed.loopVariant;
    const validLoopVariant: LoopVariantPreference =
      rawVariant === 'auto' || (rawVariant && rawVariant in LOOP_PATH_VARIANTS)
        ? rawVariant
        : DEFAULT_LOOP_VARIANT;
    const rawLang = parsed.language;
    const validLanguage: LanguagePreference =
      rawLang === 'auto' || isSupportedLang(rawLang) ? rawLang : 'auto';
    return {
      ...getDefaultProgress(),
      ...parsed,
      loopVariant: validLoopVariant,
      language: validLanguage,
      boosters: {
        ...getDefaultProgress().boosters,
        ...(parsed.boosters ?? {}),
      },
    };
  } catch {
    return getDefaultProgress();
  }
}

export async function saveProgress(progress: PlayerProgress): Promise<void> {
  try {
    await Preferences.set({
      key: STORAGE_KEY,
      value: JSON.stringify(progress),
    });
  } catch {
    // Non-fatal on restricted storage
  }
}
