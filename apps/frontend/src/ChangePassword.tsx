import { useState } from "react";
import { LockKeyhole } from "lucide-react";
import { api } from "./api";
import { FormActions, Modal, Password, useSubmit } from "./studio";

export function ChangePassword({
  username,
  notify,
}: {
  username: string;
  notify: (message: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const { submit, busy, error, clearError } = useSubmit(async (form) => {
    await api("change-password", {
      current_password: form.get("current_password"),
      new_password: form.get("new_password"),
      confirm_password: form.get("confirm_password"),
    });
    setOpen(false);
    notify("Пароль изменён");
  });
  function close() {
    if (busy) return;
    clearError();
    setOpen(false);
  }
  return (
    <>
      <button
        type="button"
        className="ui-btn ui-soft"
        onClick={() => setOpen(true)}
      >
        <LockKeyhole />
        Сменить пароль
      </button>
      {open && (
        <Modal title="Сменить пароль" onClose={close}>
          <form className="ui-form" onSubmit={submit} onInput={clearError}>
            <input
              type="hidden"
              name="username"
              value={username}
              autoComplete="username"
            />
            <p className="ui-sub">
              Вы останетесь в аккаунте <strong>{username}</strong> в этом
              браузере. На других устройствах и в других браузерах нужно будет
              войти заново.
            </p>
            <Password name="current_password" label="Текущий пароль" />
            <Password name="new_password" label="Новый пароль" create />
            <Password
              name="confirm_password"
              label="Повторите новый пароль"
              create
            />
            <FormActions busy={busy} error={error} onCancel={close}>
              Сохранить пароль
            </FormActions>
          </form>
        </Modal>
      )}
    </>
  );
}
