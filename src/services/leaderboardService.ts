import { Capacitor } from '@capacitor/core';

export const LEADERBOARD_UNLOCK_LEVEL = 10;

export interface LeaderboardEntry {
  id: string;
  name: string;
  avatarId: string;
  level: number;
  passengers: number;
  isCurrentUser?: boolean;
  rank: number;
}

interface SeedPlayer {
  id: string;
  name: string;
  avatarId: string;
  level: number;
  passengers: number;
}

const GLOBAL_SEED_PLAYERS: SeedPlayer[] = [
  { id: 'gp_1', name: 'EfeKaptan', avatarId: 'lion', level: 84, passengers: 48200 },
  { id: 'gp_2', name: 'ZeynepBus', avatarId: 'cat', level: 71, passengers: 39450 },
  { id: 'gp_3', name: 'MertRush', avatarId: 'fox', level: 63, passengers: 33800 },
  { id: 'gp_4', name: 'LunaExpress', avatarId: 'panda', level: 52, passengers: 27100 },
  { id: 'gp_5', name: 'CanYolcu', avatarId: 'dog', level: 44, passengers: 21950 },
  { id: 'gp_6', name: 'SelinLoop', avatarId: 'cat', level: 36, passengers: 17400 },
  { id: 'gp_7', name: 'KaanTurbo', avatarId: 'lion', level: 29, passengers: 13200 },
  { id: 'gp_8', name: 'DenizPro', avatarId: 'panda', level: 22, passengers: 9650 },
  { id: 'gp_9', name: 'Emir42', avatarId: 'fox', level: 16, passengers: 6820 },
  { id: 'gp_10', name: 'AylinTR', avatarId: 'dog', level: 12, passengers: 4910 },
];

/**
 * Leaderboard service designed for Google Play Games Services (Android)
 * and Apple Game Center (iOS), with a local preview leaderboard on Web.
 */
class LeaderboardService {
  public getStorePlatform(): 'play_games' | 'game_center' | 'web' {
    if (!Capacitor.isNativePlatform()) return 'web';
    return Capacitor.getPlatform() === 'ios' ? 'game_center' : 'play_games';
  }

  public isUnlocked(highestLevel: number): boolean {
    return highestLevel > LEADERBOARD_UNLOCK_LEVEL;
  }

  public getEntries(currentPlayer: {
    name: string;
    avatarId: string;
    level: number;
    passengers: number;
  }): LeaderboardEntry[] {
    const combined: Array<SeedPlayer & { isCurrentUser?: boolean }> = [
      ...GLOBAL_SEED_PLAYERS,
      {
        id: 'current_user',
        name: currentPlayer.name.trim() || 'Kaptan',
        avatarId: currentPlayer.avatarId,
        level: currentPlayer.level,
        passengers: currentPlayer.passengers,
        isCurrentUser: true,
      },
    ];

    combined.sort((a, b) => {
      if (b.level !== a.level) return b.level - a.level;
      return b.passengers - a.passengers;
    });

    return combined.map((entry, idx) => ({
      ...entry,
      rank: idx + 1,
    }));
  }

  /**
   * Hook for native Google Play Games Services / Game Center score submission.
   */
  public async submitScore(_level: number, _passengers: number): Promise<void> {
    if (!Capacitor.isNativePlatform()) return;
    // Native Play Games Services / Game Center plugin call goes here on store build.
  }
}

export const leaderboardService = new LeaderboardService();
