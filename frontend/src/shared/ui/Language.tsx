import { useState } from 'react';
import { Globe } from 'lucide-react';
import { language, readLanguage, tr } from '../i18n';
import { hasUnsavedChanges } from '../lib/navigation';
import { ConfirmDialog } from './Dialog';
import { toast } from './toast';
import './Language.css';

export function Language({ access = false }: { access?: boolean }) {
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState('');
  const target = language === 'ru' ? 'en' : 'ru';

  function change() {
    setConfirm(false);
    if (hasUnsavedChanges() || document.querySelector('[data-pending], [data-dirty]')) {
      const notice = tr('Сохраните изменения или отмените их перед сменой языка.');
      if (access) setError(notice);
      else toast(notice);
      return;
    }
    try {
      const secure = location.protocol === 'https:' ? '; Secure' : '';
      document.cookie = 'dilms_language=' + target + '; Path=/; Max-Age=31536000; SameSite=Lax' + secure;
      if (readLanguage() === target) {
        location.reload();
        return;
      }
    } catch {
      // Disabled storage must not initiate an endless reload.
    }
    setError(tr('Разрешите cookie для этой студии, чтобы изменить язык.'));
  }

  return (
    <>
      <button
        className="quiet language-switch"
        type="button"
        lang={target}
        onClick={() => {
          const form = access && document.querySelector('.access-form');
          if (
            form &&
            (form.querySelector('output, input[readonly]') ||
              Array.from(form.querySelectorAll('input')).some(
                (input) => input.value !== input.defaultValue,
              ))
          ) {
            setConfirm(true);
          } else change();
        }}
      >
        <Globe size={16} aria-hidden />
        {target === 'en' ? 'English' : 'Русский'}
      </button>
      {error && <small role="alert">{error}</small>}
      {confirm && (
        <ConfirmDialog
          message={tr('Сменить язык? Введённые данные формы не сохранятся.')}
          cancel={() => setConfirm(false)}
          accept={change}
        />
      )}
    </>
  );
}
