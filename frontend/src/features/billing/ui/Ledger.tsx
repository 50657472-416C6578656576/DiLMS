import { useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { api, collectPage, read, withKey, RequestError, type Read } from '../../../shared/api/client';
import { useAccount, useRead } from '../../../shared/api/queries';
import { today, dateLabel } from '../../../shared/lib/time';
import { Field, Form, Note, Remote, value, number } from '../../../shared/ui';
import { Dialog } from '../../../shared/ui/Dialog';
import { MonthPicker } from '../../../shared/ui/MonthPicker';
import { toast } from '../../../shared/ui/toast';
import './billing.css';

type Statement = Read<'/api/v2/students/{student_id}/ledger'>;
type Rate = NonNullable<Statement['account']>;
type Student = { student_id: number; studentName: string };
const titles = {
  rate: 'Тариф за занятие',
  payment: 'Внести оплату',
  adjustment: 'Скорректировать остаток',
};

function amount(data: FormData, key: 'amount' | 'price') {
  const money = value(data, key).trim().replace(',', '.');
  const pattern = key === 'price' ? /^\d{1,8}(\.\d{1,2})?$/ : /^\d{1,11}(\.\d{1,2})?$/;
  if (!pattern.test(money) || Number(money) <= 0)
    throw new RequestError(
      422,
      'billing.amount',
      'Введите положительную сумму с точностью до двух знаков после запятой.',
    );
  const [whole, fraction = ''] = money.split('.');
  return whole + '.' + fraction.padEnd(2, '0');
}

function RateForm({
  student_id,
  account,
  close,
  onDirtyChange,
}: {
  student_id: number;
  account: Rate | null;
  close?: () => void;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  return (
    <Form
      label="Сохранить тариф"
      version={account?.version ?? null}
      onDirtyChange={(dirty) => onDirtyChange?.(dirty)}
      success={false}
      run={async (data) => {
        await api.PUT('/api/v2/students/{student_id}/rate', {
          params: { path: { student_id } },
          body: {
            expected_version: account?.version ?? null,
            currency: value(data, 'currency').toUpperCase(),
            price: amount(data, 'price'),
          },
        });
        close?.();
        toast('Тариф сохранён');
      }}
    >
      <div className="rate-fields">
        <Field
          label="Стоимость занятия"
          inputMode="decimal"
          name="price"
          required
          data-autofocus
          defaultValue={account?.price}
        />
        <Field
          label="Валюта"
          name="currency"
          defaultValue={account?.currency ?? 'RUB'}
          required
          pattern="[A-Za-z]{3}"
          maxLength={3}
          autoCapitalize="characters"
        />
      </div>
      <small>
        Укажите три буквы валюты, например RUB или EUR. Тариф применяется к новым операциям. Прошлые
        записи сохранятся.
      </small>
    </Form>
  );
}

function EntryFields({
  account,
  initialBalance,
  adjustment,
  onRestoreRate,
}: {
  account: Rate;
  initialBalance: number;
  adjustment: boolean;
  onRestoreRate: () => void;
}) {
  // Form keeps the dirty fieldset mounted on conflicts. Keep its original currency and forecast too.
  const [{ price, currency, balance }] = useState(() => ({ ...account, balance: initialBalance }));
  const [lessons, setLessons] = useState('');
  const [custom, setCustom] = useState<string>();
  const count = Number(lessons);
  const valid =
    Number.isInteger(count) && count !== 0 && (adjustment || count > 0) && Math.abs(count) <= 999;
  const total = valid ? ((Math.round(Number(price) * 100) * count) / 100).toFixed(2) : '';
  return (
    <>
      <small>
        Сейчас занятий · {balance} · Тариф {price} {currency}
      </small>
      <Field
        name="lessons"
        label={adjustment ? 'Изменение числа занятий' : 'Количество занятий'}
        type="number"
        min={adjustment ? -999 : 1}
        max={999}
        required
        data-autofocus
        value={lessons}
        onChange={(event) => setLessons(event.target.value)}
        onInput={(event) =>
          event.currentTarget.setCustomValidity(
            event.currentTarget.valueAsNumber === 0 ? 'Укажите изменение, отличное от нуля.' : '',
          )
        }
      />
      {adjustment ? (
        <small>Например, −1 спишет одно занятие. Доход студии не изменится.</small>
      ) : (
        <>
          <Field
            name="amount"
            label={'Сумма в ' + currency}
            inputMode="decimal"
            required
            value={custom ?? total}
            onChange={(event) => setCustom(event.target.value)}
          />
          {custom !== undefined && valid ? (
            <button
              type="button"
              className="link"
              onClick={() => {
                setCustom(undefined);
                onRestoreRate();
              }}
            >
              По тарифу · {total} {currency}
            </button>
          ) : (
            <small>
              Сумма рассчитана по тарифу. Для скидки введите другую сумму. Деньги через студию не
              переводятся.
            </small>
          )}
        </>
      )}
      {valid && (
        <p className="hint" role="status">
          Останется занятий · {balance + count}
        </p>
      )}
      <Note name="note" label="Комментарий" rows={2} maxLength={500} placeholder="Необязательно" />
    </>
  );
}

function Journal({ student_id, studentName, data }: Student & { data: Statement }) {
  const { timezone } = useAccount();
  const [action, setAction] = useState<keyof typeof titles>();
  const [setupDirty, setSetupDirty] = useState(false);
  const [limit, setLimit] = useState(4);
  // Restoring a tariff changes the pending amount without a native input change.
  const [rateRevision, setRateRevision] = useState(0);
  const { account, items, balance } = data;
  if (!account || setupDirty)
    return (
      <>
        <p>Настройте тариф. Каждый проведённый урок уменьшит остаток на одно занятие.</p>
        <RateForm student_id={student_id} account={account} onDirtyChange={setSetupDirty} />
      </>
    );
  const paid = items.reduce((sum, item) => (item.kind === 'payment' ? sum + item.lessons : sum), 0);
  const close = () => setAction(undefined);
  return (
    <>
      <div className="inline between">
        <strong className="billing-balance" data-low={balance <= 1}>
          Осталось занятий · {balance}
        </strong>
        <small>Оплачено всего · {paid}</small>
      </div>
      <div className="inline between">
        <span>
          {account.price} {account.currency} за занятие
        </span>
        <button type="button" className="link" aria-haspopup="dialog" onClick={() => setAction('rate')}>
          Изменить тариф
        </button>
      </div>
      <div className="inline billing-actions">
        <button type="button" aria-haspopup="dialog" onClick={() => setAction('payment')}>
          Внести оплату
        </button>
        <button
          type="button"
          className="quiet"
          aria-haspopup="dialog"
          onClick={() => setAction('adjustment')}
        >
          Скорректировать
        </button>
      </div>
      {action && (
        <Dialog title={titles[action]} onClose={close}>
          <p>
            <strong>{studentName}</strong> · Только мне
          </p>
          {action === 'rate' ? (
            <RateForm student_id={student_id} account={account} close={close} />
          ) : (
            <Form
              replayAfterRefresh
              version={account.version}
              commandScope={String(rateRevision)}
              label={action === 'payment' ? 'Записать оплату' : 'Сохранить корректировку'}
              run={async (data, key) => {
                await api.POST('/api/v2/students/{student_id}/entries', {
                  headers: withKey(key),
                  params: { path: { student_id } },
                  body: {
                    expected_version: account.version,
                    kind: action,
                    amount: action === 'adjustment' ? '0.00' : amount(data, 'amount'),
                    lessons: number(data, 'lessons'),
                    note: value(data, 'note'),
                  },
                });
                close();
                toast(action === 'payment' ? 'Оплата записана' : 'Остаток изменён');
              }}
            >
              <EntryFields
                account={account}
                initialBalance={balance}
                adjustment={action === 'adjustment'}
                onRestoreRate={() => setRateRevision((value) => value + 1)}
              />
            </Form>
          )}
        </Dialog>
      )}
      <h3>Журнал операций</h3>
      {!items.length && <p>Записей пока нет.</p>}
      {items.slice(0, limit).map((item) => (
        <article className="row" key={item.id}>
          <div>
            <strong>
              {item.kind === 'payment'
                ? 'Оплата'
                : item.kind === 'charge'
                  ? 'Списание'
                  : item.kind === 'restore'
                    ? 'Возврат'
                    : 'Корректировка'}{' '}
              · {item.lessons > 0 ? '+' : ''}
              {item.lessons} зан.
            </strong>
            <small>
              <time dateTime={item.created_at}>{dateLabel(item.created_at, timezone)}</time> · Тариф{' '}
              {item.price} {item.currency}
            </small>
            {item.note && <p>{item.note}</p>}
          </div>
          {item.kind === 'payment' && (
            <strong>
              {item.amount} {item.currency}
            </strong>
          )}
        </article>
      ))}
      {items.length > limit && (
        <button type="button" className="link" onClick={() => setLimit(limit + 10)}>
          Показать ещё
        </button>
      )}
    </>
  );
}

export function Ledger({ student_id, studentName }: Student) {
  const { timezone } = useAccount();
  const [month, setMonth] = useState(today(timezone).slice(0, 7));
  const ledger = useRead(['ledger', student_id], (signal) =>
    collectPage((cursor) =>
      read(
        api.GET('/api/v2/students/{student_id}/ledger', {
          signal,
          params: { path: { student_id }, query: cursor ? { cursor } : {} },
        }),
      ),
    ),
  );
  const income = useRead(['income', month], (signal) =>
    read(api.GET('/api/v2/billing', { signal, params: { query: { month } } })),
  );
  return (
    <div className="columns">
      <section className="paper stack" aria-label="Оплаты ученика">
        <div className="inline between">
          <h2>Пакет занятий</h2>
          <button
            type="button"
            className="quiet"
            aria-label="Обновить журнал оплат"
            disabled={ledger.isFetching || income.isFetching}
            onClick={() => {
              void ledger.refetch();
              void income.refetch();
            }}
          >
            <RefreshCw size={17} />
          </button>
        </div>
        <Remote query={ledger}>
          {(data) => <Journal student_id={student_id} studentName={studentName} data={data} />}
        </Remote>
      </section>
      <section className="paper stack">
        <h2>Доход студии</h2>
        <MonthPicker month={month} onChange={setMonth} />
        <Remote query={income}>
          {({ income }) =>
            Object.keys(income).length ? (
              Object.entries(income).map(([currency, total]) => (
                <h3 key={currency}>
                  {total} {currency}
                </h3>
              ))
            ) : (
              <p>Платежей пока нет</p>
            )
          }
        </Remote>
        <small>Оплаты всех учеников за месяц по времени студии · {timezone}</small>
      </section>
    </div>
  );
}
