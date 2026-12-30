import { useState } from 'react';
import { RotateCcw } from 'lucide-react';
import { api, read } from '../api/client';
import { setGuestLanguage } from '../api/initialSession';
import { language, tr, type Language as Locale } from '../i18n';
import { hasUnsavedChanges } from '../lib/navigation';
import { ConfirmDialog } from './Dialog';
import { toast } from './toast';
import './Language.css';

const choices = ['ru', 'en'] as const;
const names = { ru: 'Русский', en: 'English' };

function editing() {
  return hasUnsavedChanges() || !!document.querySelector('[data-pending], [data-dirty]');
}

export function Language({ access = false, personal }: { access?: boolean; personal?: Locale | null }) {
  const [confirm, setConfirm] = useState<Locale>();
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  async function change(target: Locale | null) {
    setConfirm(undefined);
    if (saving) return;
    if (editing()) {
      const notice = tr('Сохраните изменения или отмените их перед сменой языка.');
      if (access) setError(notice);
      else toast(notice);
      return;
    }
    setError('');
    if (access) {
      if (!target || !setGuestLanguage(target)) {
        setError(tr('Разрешите хранение данных вкладки, чтобы переключить язык до входа.'));
        return;
      }
    } else {
      setSaving(true);
      try {
        await read(api.PUT('/api/v2/me/language', { body: { language: target } }));
      } catch {
        setError(tr('Не удалось сохранить язык. Попробуйте ещё раз.'));
        setSaving(false);
        return;
      }
      // Edits can begin while the language update is in flight.
      if (editing()) {
        setSaving(false);
        toast(tr('Язык сохранён. Обновите страницу после завершения правок.'));
        return;
      }
    }
    location.reload();
  }

  function select(target: Locale) {
    if (target === language && (access || personal === target)) return;
    const form = access && document.querySelector('.access-form');
    if (
      form &&
      (form.querySelector('output, input[readonly]') ||
        Array.from(form.querySelectorAll('input')).some((field) => field.value !== field.defaultValue))
    ) {
      setConfirm(target);
    } else void change(target);
  }

  return (
    <>
      <div className="language-control">
        <div
          className="language-options"
          role="group"
          aria-label={tr('Язык интерфейса')}
          aria-busy={saving}
        >
          {choices.map((choice) => (
            <button
              type="button"
              className="language-switch"
              key={choice}
              lang={choice}
              aria-label={names[choice]}
              title={names[choice]}
              aria-pressed={choice === language}
              disabled={saving}
              onClick={() => select(choice)}
            >
              {choice.toUpperCase()}
            </button>
          ))}
        </div>
        {personal && !access && (
          <button
            type="button"
            className="quiet language-default"
            disabled={saving}
            title={tr('Использовать язык студии')}
            aria-label={tr('Использовать язык студии')}
            onClick={() => void change(null)}
          >
            <RotateCcw size={16} aria-hidden />
          </button>
        )}
      </div>
      {error && <small role="alert">{error}</small>}
      {confirm && (
        <ConfirmDialog
          message={tr('Сменить язык? Введённые данные формы не сохранятся.')}
          cancel={() => setConfirm(undefined)}
          accept={() => void change(confirm)}
        />
      )}
    </>
  );
}

export function StudioLanguage({ value }: { value: Locale }) {
  return (
    <fieldset className="studio-language">
      <legend>{tr('Язык студии по умолчанию')}</legend>
      <div className="language-options">
        {choices.map((choice) => (
          <label key={choice} lang={choice} title={names[choice]}>
            <input
              type="radio"
              name="default_language"
              value={choice}
              aria-label={names[choice]}
              defaultChecked={choice === value}
            />
            <span>{choice.toUpperCase()}</span>
          </label>
        ))}
      </div>
      <small>{tr('Для страницы входа и пользователей, которые ещё не выбрали свой язык.')}</small>
    </fieldset>
  );
}
