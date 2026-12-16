# Bus Loop Rush!

A vibrant 2.5D/3D stylized mobile traffic-jam & color-sorting puzzle game built with **TypeScript, Three.js, React, and Capacitor** for **Google Play Store** and **Apple App Store**.

## Features

- **Revolving Infinity (`∞`) Passenger Loop & 3 Top Feeder Roads:** Incoming passengers pour down from 3 top-down curved lanes (Left → Center → Right, 1/3 each) into a continuously revolving `∞` loop. When passengers board a matching vehicle, real empty gaps form on the belt and dynamically refill as they pass beneath the active top feeder road.
- **8-Slot Boarding Dock:** `1` Gold **VIP** slot, `4` standard active slots, and `3` expandable `+` slots unlockable via Rewarded Video Ads or Coins.
- **3 Fixed Vehicle Classes:**
  - Compact Car (`car`): `16` passengers
  - Mid-Size Van (`van`): `24` passengers
  - Coach Bus (`bus`): `40` passengers
- **200 Progressive Labyrinth Levels (`200` → `10,000` Passengers):** Interlocking T-bone mazes, spiral pinwheels, 45° diagonal herringbone lanes, and concentric circular rings—automatically partitioned into viewport-safe multi-wave batches so large fleets never overflow mobile screens.
- **Level-Gated Boosters:**
  - **VIP** (Level 1): Lift any blocked vehicle directly into the gold VIP slot.
  - **Arrange** (Level 8): Pull matching passengers onto the `∞` belt for docked vehicles.
  - **Jumble** (Level 13): Repaint and shuffle parked vehicle colors with a 360° spin-hop animation.
- **Monetization Ready:** Built-in **Google AdMob** (Rewarded Video + Interstitial with official test unit IDs) and **RevenueCat** (unified Apple StoreKit 2 + Google Play Billing for Starter Pack, Remove Ads, Booster Bundles, Coin Packs, and Restore Purchases).
- **Multi-Language Support:** Automatic device language detection supporting **English (`en`)**, **Turkish (`tr`)**, **German (`de`)**, and **Spanish (`es`)**.
- **Audio & Haptics:** Zero-asset procedural Web Audio API sound effects + native Capacitor Haptics.

## Tech Stack

| Layer | Technology |
| :--- | :--- |
| Core Game Engine | Pure TypeScript (UI-independent, unit-tested) |
| 2.5D / 3D Rendering | Three.js (WebGL, beveled cartoon meshes, soft shadows, particles) |
| UI / HUD | React 19 + CSS + Lucide Icons |
| Bundler & Tests | Vite 6 + Vitest |
| Mobile Packaging | Capacitor (iOS & Android) |
| Ads & IAP | `@capacitor-community/admob` + `@revenuecat/purchases-capacitor` |

## Project Structure

```text
├── src/
│   ├── engine/               # Pure TypeScript game engine (collision, belt loop, solver)
│   ├── levels/               # 200-level interlocking labyrinth & multi-wave generator
│   ├── render/               # Three.js 2.5D scene, theme config, stylized vehicle/crowd meshes
│   ├── audio/                # Procedural Web Audio sound effects & Capacitor haptics
│   ├── services/             # i18n (EN/TR/DE/ES), storage, AdMob & RevenueCat services
│   ├── App.tsx               # Main HUD, modals, shop, and game controller
│   └── styles.css            # Responsive mobile-first UI styles
├── tests/
│   └── engine.test.ts        # Unit tests (collision, spacing, 200-level bounds & solvability)
├── capacitor.config.ts       # Capacitor iOS/Android configuration
└── .env.example              # Production AdMob & RevenueCat key template
```

## Getting Started

```bash
# Install dependencies
npm install

# Start local development server
npm run dev

# Run unit tests (collision, spacing, bounds, solvability)
npm test

# Create production build
npm run build
```

## Building for iOS & Android

1. Copy `.env.example` to `.env` and fill in your production **AdMob Unit IDs** and **RevenueCat Public API Keys**.
2. Build and sync native projects with Capacitor:

```bash
npm run build
npx cap add ios
npx cap add android
npx cap sync
npx cap open ios      # Opens Xcode for App Store archive
npx cap open android  # Opens Android Studio for Play Store (.aab) build
```

## License

Private / All Rights Reserved.
