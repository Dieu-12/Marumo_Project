import { Globe } from 'lucide-react';
import { useLocale } from '../../i18n/useLocale.js';
import './LanguageToggle.css';

export function LanguageToggle({ size = 'md', className = '' }) {
  const { locale, setLocale, t } = useLocale();

  return (
    <div
      className={`language-toggle ${size === 'sm' ? 'language-toggle--sm' : ''} ${className}`.trim()}
      role="group"
      aria-label={t('common.languageToggleLabel')}
    >
      <span className="language-toggle-icon" aria-hidden="true">
        <Globe size={size === 'sm' ? 13 : 14} />
      </span>
      <button
        type="button"
        className={`language-toggle-btn ${locale === 'en' ? 'language-toggle-btn--active' : ''}`.trim()}
        aria-pressed={locale === 'en'}
        aria-label={t('common.switchToEn')}
        onClick={() => setLocale('en')}
      >
        EN
      </button>
      <button
        type="button"
        className={`language-toggle-btn ${locale === 'vi' ? 'language-toggle-btn--active' : ''}`.trim()}
        aria-pressed={locale === 'vi'}
        aria-label={t('common.switchToVi')}
        onClick={() => setLocale('vi')}
      >
        VI
      </button>
    </div>
  );
}
