import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.tmsultimate.payroll',
  appName: 'TMS Ultimate',
  webDir: 'dist',
  server: {
    hostname: 'ais-pre-lneducaonrx5nsggvul2j6-67786860951.asia-east1.run.app',
    androidScheme: 'https',
    cleartext: true,
    allowNavigation: [
      'silicon-impact-l3t6m.firebaseapp.com',
      'accounts.google.com',
      '*.google.com',
      '*.googleusercontent.com',
    ],
  },
  android: {
    allowMixedContent: true,
    backgroundColor: '#0F172A',
  },
};

export default config;
