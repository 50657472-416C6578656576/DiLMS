import { MonthPicker } from '../../../shared/ui/MonthPicker';
import { useState } from 'react';
import { api, read, withKey, RequestError } from '../../../shared/api/client';
import { useAccount, useRead } from '../../../shared/api/queries';
import { today, dateLabel } from '../../../shared/lib/time';
import { Field, Form, Note, Remote, value, number } from '../../../shared/ui';

function amount(data: FormData, key: string) {
  const money = value(data, key).trim().replace(',', '.');
  if (!/^\d{1,11}(\.\d{1,2})?$/.test(money))
    throw new RequestError(
      422,
      'billing.amount',
      'Введите сумму с точностью до двух знаков после запятой.',
    );
  const [whole, fraction = ''] = money.split('.');
  return whole + '.' + fraction.padEnd(2, '0');
}
function EntryFields({
  price,
  currency,
  balance,
  onRestoreRate,
}: {
  price: string;
  currency: string;
  balance: number;
  onRestoreRate: () => void;
}) {
  const [adjustment, setAdjustment] = useState(false);
  const [lessons, setLessons] = useState('');
  const [custom, setCustom] = useState<string>();
  const count = Number(lessons);
  const valid =
    Number.isInteger(count) && count !== 0 && (adjustment || count > 0) && Math.abs(count) <= 999;
  const total = valid ? ((Math.round(Number(price) * 100) * count) / 100).toFixed(2) : '';
  return (
    <>
      <label>
        Операция
        <select
          name="kind"
          value={adjustment ? 'adjustment' : 'payment'}
          onChange={(event) => {
            setAdjustment(event.target.value === 'adjustment');
            setLessons('');
            setCustom(undefined);
          }}
        >
          <option value="payment">Оплата пакета</option>
          <option value="adjustment">Корректировка остатка</option>
        </select>
      </label>
      <Field
        key={String(adjustment)}
        name="lessons"
        label="Изменение числа занятий"
        type="number"
        min={adjustment ? -999 : 1}
        max={999}
        required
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
            <small>Сумма рассчитана по тарифу. Для скидки введите другую сумму.</small>
          )}
        </>
      )}
      {valid && (
        <p className="hint" role="status">
          Останется занятий · {balance + count}
        </p>
      )}
    </>
  );
}

export function Ledger({ student_id }: { student_id: number }) {
  const { timezone } = useAccount();
  const [month, setMonth] = useState(today(timezone).slice(0, 7));
  // Restoring a tariff changes the pending amount without a native input change.
  const [rateRevision, setRateRevision] = useState(0);
  const path = { student_id };
  const ledger = useRead(['ledger', student_id], async (signal) => {
    const first = await read(
      api.GET('/api/v2/students/{student_id}/ledger', { signal, params: { path } }),
    );
    let cursor = first.next_cursor;
    while (cursor) {
      const next = await read(
        api.GET('/api/v2/students/{student_id}/ledger', { signal, params: { path, query: { cursor } } }),
      );
      first.items.push(...next.items);
      cursor = next.next_cursor;
    }
    return first;
  });
  const income = useRead(['income', month], (signal) =>
    read(api.GET('/api/v2/billing', { signal, params: { query: { month } } })),
  );
  return (
    <div className="columns">
      <section className="paper stack">
        <h2>Пакет занятий</h2>
        <Remote query={ledger}>
          {({ account, balance, items }) => (
            <>
              <strong>Осталось занятий · {balance}</strong>
              <details open={!account}>
                <summary>Тариф {account && account.price + ' ' + account.currency}</summary>
                <Form
                  version={account?.version ?? null}
                  run={(data) =>
                    api.PUT('/api/v2/students/{student_id}/rate', {
                      params: { path },
                      body: {
                        expected_version: account?.version ?? null,
                        currency: value(data, 'currency').toUpperCase(),
                        price: amount(data, 'price'),
                      },
                    })
                  }
                >
                  <Field
                    label="Стоимость занятия"
                    inputMode="decimal"
                    name="price"
                    required
                    defaultValue={account?.price}
                  />
                  <Field
                    label="Валюта"
                    name="currency"
                    defaultValue={account?.currency ?? 'RUB'}
                    required
                    maxLength={3}
                  />
                </Form>
              </details>
              {account && (
                <Form
                  version={account.version}
                  commandScope={String(rateRevision)}
                  label="Внести запись"
                  reset
                  run={(data, key) =>
                    api.POST('/api/v2/students/{student_id}/entries', {
                      headers: withKey(key),
                      params: { path },
                      body: {
                        expected_version: account.version,
                        kind: data.get('kind') === 'payment' ? 'payment' : 'adjustment',
                        amount: data.get('kind') === 'adjustment' ? '0.00' : amount(data, 'amount'),
                        lessons: number(data, 'lessons'),
                        note: value(data, 'note'),
                      },
                    })
                  }
                >
                  <EntryFields
                    price={account.price}
                    currency={account.currency}
                    balance={balance}
                    onRestoreRate={() => setRateRevision((value) => value + 1)}
                  />
                  <Note name="note" label="Комментарий" />
                </Form>
              )}
              {items.map((item) => (
                <div key={item.id} className="row">
                  <div>
                    <small>{dateLabel(item.created_at, timezone)}</small>
                    <b>
                      {item.kind === 'payment'
                        ? 'Оплата'
                        : item.kind === 'charge'
                          ? 'Списание'
                          : item.kind === 'restore'
                            ? 'Возврат'
                            : 'Корректировка'}{' '}
                      · {item.lessons > 0 ? '+' : ''}
                      {item.lessons}
                    </b>
                    <p>{item.note}</p>
                  </div>
                  {item.kind === 'payment' && (
                    <span>
                      {item.amount} {item.currency}
                    </span>
                  )}
                </div>
              ))}
            </>
          )}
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
      </section>
    </div>
  );
}
