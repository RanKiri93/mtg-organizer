import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.planeswalk.mtgorganizer',
  appName: 'Planeswalk',
  webDir: 'dist',
  backgroundColor: '#0E0F12',
  plugins: {
    SystemBars: {
      // Draw behind the status/navigation bars; the layout pads itself with env(safe-area-inset-*).
      insetsHandling: 'native',
      initialViewportFitValueHint: 'cover',
      style: 'DARK',
    },
  },
};

export default config;
