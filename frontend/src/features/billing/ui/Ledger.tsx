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
export function Ledger({ student_id }: { student_id: number }) {
  const { timezone } = useAccount();
  const [month, setMonth] = useState(today(timezone).slice(0, 7));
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
                  label="Внести запись"
                  reset
                  run={(data, key) =>
                    api.POST('/api/v2/students/{student_id}/entries', {
                      headers: withKey(key),
                      params: { path },
                      body: {
                        expected_version: account.version,
                        kind: data.get('kind') === 'payment' ? 'payment' : 'adjustment',
                        amount: amount(data, 'amount'),
                        lessons: number(data, 'lessons'),
                        note: value(data, 'note'),
                      },
                    })
                  }
                >
                  <label>
                    Операция
                    <select name="kind">
                      <option value="payment">Оплата пакета</option>
                      <option value="adjustment">Корректировка остатка</option>
                    </select>
                  </label>
                  <Field
                    name="amount"
                    label={'Сумма в ' + account.currency + ' · 0 для корректировки'}
                    inputMode="decimal"
                    required
                  />
                  <Field
                    name="lessons"
                    label="Изменение числа занятий"
                    type="number"
                    min={-999}
                    max={999}
                    required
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
                  <span>
                    {item.amount} {item.currency}
                  </span>
                </div>
              ))}
            </>
          )}
        </Remote>
      </section>
      <section className="paper stack">
        <h2>Доход студии</h2>
        <Field
          name="month"
          label="Месяц"
          type="month"
          value={month}
          onChange={(event) => {
            if (event.target.value) setMonth(event.target.value);
          }}
        />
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
