import { Globe } from 'lucide-react';
import { useI18n } from '../context/I18nContext';

interface LanguageToggleProps {
  className?: string;
  compact?: boolean;
}

export function LanguageToggle({ className = '', compact = false }: LanguageToggleProps) {
  const { lang, setLanguage, t } = useI18n();

  return (
    <div
      role="group"
      aria-label={t('common.switchLanguage')}
      className={`inline-flex items-center rounded-lg border border-white/10 bg-white/[0.04] p-0.5 text-[11px] font-semibold select-none ${className}`}
    >
      {!compact && <Globe className="h-3.5 w-3.5 text-slate-400 ms-1.5 me-1 shrink-0" />}
      <button
        type="button"
        onClick={() => void setLanguage('en')}
        aria-pressed={lang === 'en'}
        className={`px-2 py-1 rounded-md transition-colors cursor-pointer whitespace-nowrap ${
          lang === 'en'
            ? 'bg-cyan-500/20 text-cyan-200 border border-cyan-400/30'
            : 'text-slate-400 hover:text-white border border-transparent'
        }`}
      >
        EN
      </button>
      <span className="text-slate-600 px-0.5">|</span>
      <button
        type="button"
        onClick={() => void setLanguage('fa')}
        aria-pressed={lang === 'fa'}
        className={`px-2 py-1 rounded-md transition-colors cursor-pointer whitespace-nowrap ${
          lang === 'fa'
            ? 'bg-purple-500/25 text-purple-100 border border-purple-400/30'
            : 'text-slate-400 hover:text-white border border-transparent'
        }`}
      >
        فا
      </button>
    </div>
  );
}
