import React, { useState } from 'react';
import { Download, Smartphone, WifiOff, X } from 'lucide-react';
import { useOnlineStatus, usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  compact?: boolean;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({ compact = false }) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  const handleClick = async () => {
    if (isInstallable) {
      await install();
    } else {
      setShowGuide(true);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={handleClick}
        className={`inline-flex items-center justify-center gap-2 rounded-xl font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer min-h-[40px] ${
          compact
            ? 'bg-teal-700 px-3.5 py-2 text-xs text-white hover:bg-teal-800'
            : 'bg-slate-900 px-4 py-2.5 text-sm text-white hover:bg-slate-800'
        }`}
      >
        {isInstallable ? <Download className="h-4 w-4 shrink-0" /> : <Smartphone className="h-4 w-4 shrink-0" />}
        <span>{compact ? 'Install App' : 'Install Android App'}</span>
      </button>

      {showGuide && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/50 backdrop-blur-xs sm:items-center sm:p-4"
          onClick={() => setShowGuide(false)}
        >
          <div
            className="animate-sheet-up w-full max-w-md rounded-t-3xl bg-white p-6 shadow-xl sm:rounded-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mx-auto mb-4 h-1.5 w-10 rounded-full bg-slate-300 sm:hidden" />
            <div className="flex items-start justify-between gap-4">
              <div>
                <h3 className="font-display text-lg font-semibold text-slate-900">
                  {isIOS ? 'Install on iPhone or iPad' : 'Install Attendify Pro on Android'}
                </h3>
                <p className="mt-1 text-sm text-slate-600">
                  Run offline from your home screen with full-screen standalone navigation.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                aria-label="Close install instructions"
                className="flex h-11 w-11 items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 hover:text-slate-900"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {isIOS ? (
              <ol className="mt-5 space-y-3 text-sm text-slate-700">
                <li className="flex gap-3">
                  <span className="font-mono font-semibold text-teal-700">01</span>
                  <span>Open this app in Safari and tap the Share icon in the bottom toolbar.</span>
                </li>
                <li className="flex gap-3">
                  <span className="font-mono font-semibold text-teal-700">02</span>
                  <span>Scroll down and select Add to Home Screen.</span>
                </li>
                <li className="flex gap-3">
                  <span className="font-mono font-semibold text-teal-700">03</span>
                  <span>Tap Add to launch Attendify Pro as a standalone mobile app.</span>
                </li>
              </ol>
            ) : (
              <ol className="mt-5 space-y-3 text-sm text-slate-700">
                <li className="flex gap-3">
                  <span className="font-mono font-semibold text-teal-700">01</span>
                  <span>Open the shared app URL in Google Chrome on your Android phone.</span>
                </li>
                <li className="flex gap-3">
                  <span className="font-mono font-semibold text-teal-700">02</span>
                  <span>Tap the three-dot browser menu in the top-right corner.</span>
                </li>
                <li className="flex gap-3">
                  <span className="font-mono font-semibold text-teal-700">03</span>
                  <span>Tap Install app or Add to Home screen for instant offline access.</span>
                </li>
              </ol>
            )}

            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="mt-6 flex h-12 w-full items-center justify-center rounded-xl bg-slate-900 text-sm font-medium text-white hover:bg-slate-800"
            >
              Got it
            </button>
          </div>
        </div>
      )}
    </>
  );
};

export const OfflineIndicator: React.FC = () => {
  const isOnline = useOnlineStatus();

  if (isOnline) return null;

  return (
    <div
      role="status"
      className="fixed bottom-20 left-4 z-40 flex items-center gap-2 rounded-xl bg-amber-700 px-3.5 py-2 text-xs font-medium text-white shadow-lg lg:bottom-5"
    >
      <WifiOff className="h-3.5 w-3.5 shrink-0" />
      <span>Offline Mode · Local payroll data active</span>
    </div>
  );
};
