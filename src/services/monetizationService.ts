import { Capacitor } from '@capacitor/core';
import { AdMob, RewardAdPluginEvents } from '@capacitor-community/admob';
import { Purchases } from '@revenuecat/purchases-capacitor';

export type IapProductId =
  | 'remove_ads'
  | 'starter_pack'
  | 'coins_small'
  | 'coins_medium'
  | 'booster_bundle';

export interface ShopProduct {
  id: IapProductId;
  priceLabel: string;
  nonConsumable?: boolean;
  coins?: number;
  boosters?: { vip: number; arrange: number; jumble: number };
  removesAds?: boolean;
}

export const SHOP_CATALOG: ShopProduct[] = [
  {
    id: 'starter_pack',
    priceLabel: '$2.99',
    nonConsumable: true,
    removesAds: true,
    coins: 500,
    boosters: { vip: 3, arrange: 3, jumble: 3 },
  },
  {
    id: 'remove_ads',
    priceLabel: '$4.99',
    nonConsumable: true,
    removesAds: true,
  },
  {
    id: 'booster_bundle',
    priceLabel: '$3.99',
    boosters: { vip: 5, arrange: 5, jumble: 5 },
  },
  {
    id: 'coins_small',
    priceLabel: '$1.99',
    coins: 500,
  },
  {
    id: 'coins_medium',
    priceLabel: '$4.99',
    coins: 1500,
  },
];

/**
 * Official Google AdMob TEST unit IDs.
 * Replace with your production AdMob Unit IDs via environment variables before store release.
 */
const ADMOB_IDS = {
  ios: {
    interstitial:
      import.meta.env.VITE_ADMOB_IOS_INTERSTITIAL ||
      'ca-app-pub-3940256099942544/4411468910',
    rewarded:
      import.meta.env.VITE_ADMOB_IOS_REWARDED ||
      'ca-app-pub-3940256099942544/1712485313',
  },
  android: {
    interstitial:
      import.meta.env.VITE_ADMOB_ANDROID_INTERSTITIAL ||
      'ca-app-pub-3940256099942544/1033173712',
    rewarded:
      import.meta.env.VITE_ADMOB_ANDROID_REWARDED ||
      'ca-app-pub-3940256099942544/5224354917',
  },
};

const REVENUECAT_KEYS = {
  ios: import.meta.env.VITE_RC_IOS_API_KEY || '',
  android: import.meta.env.VITE_RC_ANDROID_API_KEY || '',
};

class MonetizationService {
  private initialized = false;

  public async init(): Promise<void> {
    if (this.initialized) return;
    this.initialized = true;

    if (!Capacitor.isNativePlatform()) {
      return;
    }

    const platform = Capacitor.getPlatform() as 'ios' | 'android';

    try {
      await AdMob.initialize({
        initializeForTesting: import.meta.env.DEV,
      });
    } catch (err) {
      console.warn('[AdMob] init skipped:', err);
    }

    try {
      const apiKey = REVENUECAT_KEYS[platform];
      if (apiKey) {
        await Purchases.configure({ apiKey });
      }
    } catch (err) {
      console.warn('[RevenueCat] init skipped:', err);
    }
  }

  /**
   * Shows an interstitial ad on native platforms (respects Remove Ads flag & level gate).
   */
  public async showInterstitialIfEligible(
    adsRemoved: boolean,
    currentLevel: number,
    levelsSinceAd: number
  ): Promise<boolean> {
    if (adsRemoved || currentLevel < 5 || levelsSinceAd < 2) {
      return false;
    }

    if (!Capacitor.isNativePlatform()) {
      return true;
    }

    const platform = Capacitor.getPlatform() as 'ios' | 'android';
    try {
      await AdMob.prepareInterstitial({
        adId: ADMOB_IDS[platform].interstitial,
        isTesting: import.meta.env.DEV,
      });
      await AdMob.showInterstitial();
      return true;
    } catch (err) {
      console.warn('[AdMob] interstitial failed:', err);
      return false;
    }
  }

  /**
   * Shows a Rewarded Video ad. On Web preview, simulates a brief reward flow so
   * gameplay and monetization loops can be tested end-to-end in the browser.
   */
  public async showRewardedAd(): Promise<boolean> {
    if (!Capacitor.isNativePlatform()) {
      await new Promise((r) => setTimeout(r, 350));
      return true;
    }

    const platform = Capacitor.getPlatform() as 'ios' | 'android';
    return new Promise(async (resolve) => {
      let rewarded = false;
      const rewardListener = await AdMob.addListener(
        RewardAdPluginEvents.Rewarded,
        () => {
          rewarded = true;
        }
      );
      const dismissListener = await AdMob.addListener(
        RewardAdPluginEvents.Dismissed,
        () => {
          rewardListener.remove();
          dismissListener.remove();
          resolve(rewarded);
        }
      );

      try {
        await AdMob.prepareRewardVideoAd({
          adId: ADMOB_IDS[platform].rewarded,
          isTesting: import.meta.env.DEV,
        });
        await AdMob.showRewardVideoAd();
      } catch (err) {
        console.warn('[AdMob] rewarded failed:', err);
        rewardListener.remove();
        dismissListener.remove();
        resolve(false);
      }
    });
  }

  /**
   * Purchases a product via RevenueCat (StoreKit 2 / Google Play Billing) on native,
   * or simulates purchase on Web preview.
   */
  public async purchaseProduct(productId: IapProductId): Promise<boolean> {
    if (!Capacitor.isNativePlatform()) {
      await new Promise((r) => setTimeout(r, 250));
      return true;
    }

    try {
      const offerings = await Purchases.getOfferings();
      const pkg = offerings.current?.availablePackages.find(
        (p) => p.product.identifier === productId
      );
      if (!pkg) {
        console.warn('[RevenueCat] product not found in current offering:', productId);
        return false;
      }
      await Purchases.purchasePackage({ aPackage: pkg });
      return true;
    } catch (err) {
      console.warn('[RevenueCat] purchase canceled or failed:', err);
      return false;
    }
  }

  public async restorePurchases(): Promise<{ adsRemoved: boolean }> {
    if (!Capacitor.isNativePlatform()) {
      return { adsRemoved: false };
    }
    try {
      const { customerInfo } = await Purchases.restorePurchases();
      const hasNoAds = Boolean(customerInfo.entitlements.active['remove_ads']);
      return { adsRemoved: hasNoAds };
    } catch (err) {
      console.warn('[RevenueCat] restore failed:', err);
      return { adsRemoved: false };
    }
  }
}

export const monetizationService = new MonetizationService();
