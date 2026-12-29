import { tr } from '../../../shared/i18n';
import { useState } from 'react';
import { ChevronRight, RefreshCw, Wallet } from 'lucide-react';
import { api, read, type Read } from '../../../shared/api/client';
import { useAccount, useRead } from '../../../shared/api/queries';
import { today } from '../../../shared/lib/time';
import { Empty, Remote } from '../../../shared/ui';
import { Dialog } from '../../../shared/ui/Dialog';
import { MonthPicker } from '../../../shared/ui/MonthPicker';
import './billing.css';

type Summary = Read<'/api/v2/billing'>;

export function Income({ income }: Pick<Summary, 'income'>) {
  const { timezone } = useAccount();
  const currencies = Object.keys(income).sort();
  return (
    <>
      {currencies.length ? (
        <div className="inline billing-income">
          {currencies.map((currency) => (
            <strong key={currency}>
              {income[currency]} {currency}
            </strong>
          ))}
        </div>
      ) : (
        <p>{tr('Платежей за этот месяц пока нет.')}</p>
      )}
      <small>
        {tr('Оплаты всех учеников за месяц по времени студии · ')}
        {timezone}
      </small>
    </>
  );
}

function OverviewDialog({ initialMonth, close }: { initialMonth: string; close: () => void }) {
  const [month, setMonth] = useState(initialMonth);
  const report = useRead(['income', month, 'overview'], (signal) =>
    read(api.GET('/api/v2/billing', { signal, params: { query: { month, overview: true } } })),
  );
  return (
    <Dialog title={tr('Оплаты студии')} variant="sheet" onClose={close}>
      <div className="inline between">
        <h3>{tr('Доход за месяц')}</h3>
        <button
          type="button"
          className="quiet"
          aria-label={tr('Обновить оплаты')}
          disabled={report.isFetching}
          onClick={() => void report.refetch()}
        >
          <RefreshCw size={17} />
        </button>
      </div>
      <MonthPicker month={month} onChange={setMonth} />
      <Remote query={report}>
        {({ income, accounts }) => (
          <>
            <Income income={income} />
            <h3>{tr('Остаток занятий на сегодня')}</h3>
            {accounts.length ? (
              <>
                <small>{tr('Выберите ученика, чтобы внести оплату или открыть журнал.')}</small>
                <div>
                  {accounts.map(({ student_id, name, price, currency, balance }) => (
                    <a
                      key={student_id}
                      className="billing-account"
                      href={'#billing/' + student_id}
                      onClick={close}
                    >
                      <span>
                        <strong>{name}</strong>
                        <small>
                          {price ? price + ' ' + currency + tr(' за занятие') : tr('Тариф не настроен')}
                        </small>
                      </span>
                      {price && (
                        <span className="billing-balance" data-low={balance <= 1}>
                          {tr('Остаток · ')}
                          {balance}
                        </span>
                      )}
                      <ChevronRight size={17} />
                    </a>
                  ))}
                </div>
              </>
            ) : (
              <Empty>
                {tr('Нет активных учеников.')}{' '}
                <a href="#students" onClick={close}>
                  {tr('К ученикам')}
                </a>
              </Empty>
            )}
          </>
        )}
      </Remote>
    </Dialog>
  );
}

export function BillingOverview({ month }: { month?: string }) {
  const { role, timezone } = useAccount();
  const [open, setOpen] = useState(false);
  if (role !== 'teacher') return null;
  return (
    <>
      <button
        type="button"
        className={month ? 'link' : 'button quiet'}
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        <Wallet size={17} /> {month ? tr('Все ученики') : tr('Сводка оплат')}
      </button>
      {open && (
        <OverviewDialog
          initialMonth={month ?? today(timezone).slice(0, 7)}
          close={() => setOpen(false)}
        />
      )}
    </>
  );
}
