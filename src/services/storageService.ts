import { Preferences } from '@capacitor/preferences';
import { BoosterType } from '../engine/types';
import { detectDeviceLanguage, SupportedLang } from './i18n';

export interface PlayerProgress {
  currentLevel: number;
  highestLevel: number;
  coins: number;
  boosters: Record<BoosterType, number>;
  adsRemoved: boolean;
  soundEnabled: boolean;
  hapticsEnabled: boolean;
  colorblindMode: boolean;
  language: SupportedLang;
  levelsCompletedSinceAd: number;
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
    language: detectDeviceLanguage(),
    levelsCompletedSinceAd: 0,
  };
}

export async function loadProgress(): Promise<PlayerProgress> {
  try {
    const { value } = await Preferences.get({ key: STORAGE_KEY });
    if (!value) return getDefaultProgress();
    const parsed = JSON.parse(value) as Partial<PlayerProgress>;
    return {
      ...getDefaultProgress(),
      ...parsed,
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
