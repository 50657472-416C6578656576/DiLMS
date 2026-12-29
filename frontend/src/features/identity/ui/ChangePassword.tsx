import { useState } from 'react';
import { KeyRound } from 'lucide-react';
import { go } from '../../../shared/lib/navigation';
import { api, RequestError } from '../../../shared/api/client';
import { useAccount } from '../../../shared/api/queries';
import { Form, value } from '../../../shared/ui';
import { Dialog } from '../../../shared/ui/Dialog';
import { toast } from '../../../shared/ui/toast';
import { Password } from './Access';
import './Profile.css';

export type PasswordChanged = () => Promise<void>;
export function ChangePassword({
  passwordChanged,
  direct = false,
}: {
  passwordChanged: PasswordChanged;
  direct?: boolean;
}) {
  const user = useAccount();
  const [open, setOpen] = useState(direct);
  function close() {
    setOpen(false);
    if (direct) go('today');
  }
  return (
    <>
      <button
        type="button"
        className="quiet change-password"
        aria-haspopup="dialog"
        aria-label="Сменить пароль"
        title="Сменить пароль"
        onClick={() => setOpen(true)}
      >
        <KeyRound size={18} />
        <span>Сменить пароль</span>
      </button>
      {open && (
        <Dialog title="Сменить пароль" onClose={close}>
          <Form
            label="Сохранить пароль"
            refresh={false}
            success={false}
            reset
            run={async (form) => {
              const next = value(form, 'new_password');
              if (value(form, 'confirm_password') !== next)
                throw new RequestError(422, 'password.mismatch', 'Пароли не совпадают.', 0, [
                  'confirm_password',
                ]);
              try {
                await api.POST('/api/v2/me/password', {
                  body: { current_password: value(form, 'current_password'), new_password: next },
                });
              } catch (error) {
                if (error instanceof RequestError && error.code.startsWith('password.'))
                  throw new RequestError(error.status, error.code, error.message, error.retryAfter, [
                    error.code === 'password.invalid' ? 'current_password' : 'new_password',
                  ]);
                throw error;
              }
              close();
              toast('Пароль изменён. Остальные сеансы завершены.');
              void passwordChanged();
            }}
          >
            {user.username && (
              <input type="hidden" name="username" value={user.username} autoComplete="username" />
            )}
            <p>
              Вы останетесь в аккаунте <strong>{user.username || user.name}</strong> в этом браузере. На
              других устройствах и в других браузерах нужно будет войти заново.
            </p>
            <Password name="current_password" label="Текущий пароль" login />
            <div className="profile-field">
              <Password name="new_password" label="Новый пароль" login={false} />
              <small>От 8 символов. Избегайте простых паролей и сочетаний из одних цифр.</small>
            </div>
            <Password name="confirm_password" label="Повторите новый пароль" login={false} />
          </Form>
        </Dialog>
      )}
    </>
  );
}
