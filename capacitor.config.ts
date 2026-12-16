import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.buslooprush.game',
  appName: 'Bus Loop Rush!',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
  },
  plugins: {
    AdMob: {
      initializeForTesting: true,
    },
  },
};

export default config;
