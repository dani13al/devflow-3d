import { useState } from 'react';
import { Download, WifiOff } from 'lucide-react';
import { useI18n } from '../context/I18nContext';
import { useOnlineStatus, usePWAInstall } from '../hooks/usePWAInstall';

export function PWAInstallButton({ compact = false }: { compact?: boolean }) {
  const { t } = useI18n();
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) return null;

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => void install()}
        className={`focus-ring inline-flex items-center justify-center gap-2 rounded-lg border border-cyan-400/30 bg-cyan-400/10 text-cyan-200 hover:bg-cyan-400/20 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
          compact ? 'px-3 py-1.5 text-xs font-medium' : 'px-4 py-2 text-sm font-medium'
        }`}
      >
        <Download className="h-4 w-4 shrink-0" />
        <span>{t('pwa.installApp')}</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          className={`focus-ring inline-flex items-center justify-center gap-2 rounded-lg border border-white/15 bg-white/5 text-slate-200 hover:bg-white/10 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            compact ? 'px-3 py-1.5 text-xs font-medium' : 'px-4 py-2 text-sm font-medium'
          }`}
        >
          <Download className="h-4 w-4 shrink-0" />
          <span>{t('pwa.installIOS')}</span>
        </button>

        {showIOSGuide && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
            <div className="surface-solid w-full max-w-sm rounded-2xl p-6 shadow-2xl">
              <h3 className="text-lg font-semibold text-white">{t('pwa.iosTitle')}</h3>
              <p className="mt-2 text-sm leading-relaxed text-slate-300 space-y-1">
                <span className="block">{t('pwa.iosStep1')}</span>
                <span className="block">{t('pwa.iosStep2')}</span>
                <span className="block text-cyan-200">{t('pwa.iosStep3')}</span>
              </p>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="focus-ring mt-5 w-full rounded-lg bg-white/10 py-2.5 text-sm font-medium text-white hover:bg-white/15 transition-colors cursor-pointer"
              >
                {t('common.close')}
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
}

export function OfflineIndicator() {
  const { t } = useI18n();
  const isOnline = useOnlineStatus();
  if (isOnline) return null;

  return (
    <div
      role="status"
      className="fixed bottom-20 start-4 z-50 inline-flex items-center gap-2 rounded-lg border border-amber-400/35 bg-amber-950/90 px-3 py-2 text-xs font-medium text-amber-200 shadow-lg md:bottom-4"
    >
      <WifiOff className="h-3.5 w-3.5 shrink-0" />
      <span>{t('app.offlineBanner')}</span>
    </div>
  );
}
