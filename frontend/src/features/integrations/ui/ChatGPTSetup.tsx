import { tr } from '../../../shared/i18n';
import { useState, type ReactNode } from 'react';
import type { Read } from '../../../shared/api/client';
import { check, guide, instruction, keys, platform, plugins } from '../model/setupInstruction';
import { CopyValue } from './CopyValue';

function Workspace({ team, setTeam }: { team: boolean; setTeam: (value: boolean) => void }) {
  return (
    <section className="stack">
      <h3>
        <span>1</span>
        {tr(' Выберите пространство ChatGPT')}
      </h3>
      <div
        className="inline mcp-choice"
        role="group"
        aria-label={tr('Для какого пространства показать шаги')}
      >
        <button type="button" className="quiet" aria-pressed={!team} onClick={() => setTeam(false)}>
          {tr('Личное')}
        </button>
        <button type="button" className="quiet" aria-pressed={team} onClick={() => setTeam(true)}>
          {tr('Пространство команды')}
        </button>
      </div>
      <p aria-live="polite">
        {team
          ? tr(
              'В меню профиля ChatGPT выберите команду и запомните название. Проверьте, что вам разрешено добавлять свои MCP-серверы. Если такого права нет, можно выбрать личное пространство.',
            )
          : tr(
              'В меню профиля ChatGPT выберите личное пространство. Создавать команду не нужно. Если потребуется туннель, войдите в OpenAI Platform под тем же аккаунтом и выберите его личную организацию.',
            )}
      </p>
      <p>
        {tr('Откройте')}{' '}
        <a href={plugins} target="_blank" rel="noreferrer">
          ChatGPT Plugins
        </a>{' '}
        {tr(
          'в браузере. Если DiLMS уже есть, сверьте Server URL или Tunnel ID с этой студией. При совпадении подключите плагин и перейдите к проверке. Иначе оставьте его без изменений и выберите',
        )}
        <strong> + → Add custom MCP server</strong>
        {tr('. Оставьте вкладку открытой.')}
      </p>
    </section>
  );
}

const readScopes = {
  'lessons:read': tr('Читать материалы и расписание'),
  'answers:read': tr('Читать сданные ответы учеников'),
  'notes:read': tr('Читать личные заметки к урокам'),
  'profile_notes:read': tr('Читать личные записи в карточках учеников'),
};

function OAuthScopes() {
  const [selected, setSelected] = useState<string[]>([]);
  const scopes = ['drafts', ...Object.keys(readScopes).filter((key) => selected.includes(key))].join(
    ', ',
  );
  return (
    <details className="mcp-guide">
      <summary>{tr('Дополнительные права ChatGPT после проверки')}</summary>
      <div className="mcp-direct stack">
        <p>
          {tr(
            'Для первой проверки достаточно drafts. Если позже понадобится чтение, выберите только нужные права для поля Base scopes. Ответы и заметки могут содержать персональные данные.',
          )}
        </p>
        <fieldset>
          <legend>{tr('Для доступа к ответам и заметкам нужны материалы')}</legend>
          {Object.entries(readScopes).map(([scope, label]) => (
            <label key={scope}>
              <input
                type="checkbox"
                checked={selected.includes(scope)}
                disabled={scope !== 'lessons:read' && !selected.includes('lessons:read')}
                onChange={(event) => {
                  if (event.target.checked) setSelected([...selected, scope]);
                  else
                    setSelected(
                      scope === 'lessons:read' ? [] : selected.filter((item) => item !== scope),
                    );
                }}
              />
              {label}
            </label>
          ))}
        </fieldset>
        <CopyValue key={scopes} text={scopes} label={tr('Скопировать Base scopes')} />
        <small>
          {tr(
            'Копирование не меняет доступ. Подключите плагин заново и проверьте список прав в DiLMS перед подтверждением.',
          )}
        </small>
      </div>
    </details>
  );
}

function NewTunnelGuide({ available, team }: { available: boolean; team: boolean }) {
  return (
    <div className="mcp-new stack">
      {!available && (
        <p className="mcp-hint">
          {tr(
            'Это пример. Выполняйте следующие действия только в студии, где доступна кнопка «Добавить туннель».',
          )}
        </p>
      )}
      <ol>
        <li>
          {tr('Откройте')}{' '}
          <a href={platform} target="_blank" rel="noreferrer">
            {tr('Туннели OpenAI Platform')}
          </a>
          {tr('. Выберите ')}
          {team ? tr('организацию команды') : tr('личную организацию')}
          {tr(
            ', создайте туннель и задайте имя, например «Мой DiLMS». Для этого нужны права Tunnels Read и Manage.',
          )}
        </li>
        <li>
          {tr('В настройках туннеля укажите организацию Platform и добавьте именно то')}
          <strong>{tr(' рабочее пространство ChatGPT')}</strong>
          {tr(', которое выбрали в первом шаге. Сохраните изменения и скопируйте ')}
          <strong>Tunnel ID</strong>.
        </li>
        <li>
          {available ? (
            <>
              {tr('В той же организации создайте')}{' '}
              <a href={keys} target="_blank" rel="noreferrer">
                {tr('ключ проекта')}
              </a>
            </>
          ) : (
            <>{tr('Для запуска понадобится отдельный ключ проекта из той же организации')}</>
          )}{' '}
          {tr('с доступом ')}
          <strong>{tr('Restricted → Tunnels → Read и Use')}</strong>
          {tr('. Остальные права отключите.')}
        </li>
        <li>
          {tr(
            'В DiLMS нажмите «Добавить туннель», вставьте ID и ключ, нажмите «Добавить». DiLMS запустит туннель на сервере. Дождитесь статуса «В сети».',
          )}
        </li>
      </ol>
      <details className="mcp-guide">
        <summary>{tr('Пример заполнения и проверка привязки')}</summary>
        <dl className="mcp-example">
          <dt>{tr('Организация в Platform')}</dt>
          <dd>
            {team
              ? tr('Организация команды с правом управления туннелями')
              : tr('Личная организация того же аккаунта')}
          </dd>
          <dt>{tr('Пространство в ChatGPT')}</dt>
          <dd>
            {team ? tr('Пространство вашей команды из шага 1') : tr('Личное пространство преподавателя')}
          </dd>
          <dt>{tr('Название туннеля в DiLMS')}</dt>
          <dd>{tr('Мой DiLMS')}</dd>
          <dt>{tr('ID из OpenAI')}</dt>
          <dd>{tr('Значение tunnel_… из карточки туннеля')}</dd>
          <dt>{tr('Куда вставлять ключ')}</dt>
          <dd>{tr('Только в защищённом поле рабочей студии')}</dd>
        </dl>
        <p>
          {tr(
            'Нет ID в списке ChatGPT? Проверьте привязку пространства в Platform и права Tunnels Read и Use. Одной организации недостаточно. Если пространство не предлагается, проверьте аккаунт и право управлять туннелями в нём.',
          )}{' '}
          <a href={guide} target="_blank" rel="noreferrer">
            {tr('Инструкция OpenAI')}
          </a>
        </p>
      </details>
    </div>
  );
}

export function ChatGPTSetup({
  page,
  onImport,
  children,
}: {
  page: Read<'/api/v2/tunnels'> | undefined;
  onImport: (() => void) | undefined;
  children: ReactNode;
}) {
  const [team, setTeam] = useState(false);
  const direct = page?.chatgpt_cimd && page.mcp_url;
  const local =
    ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname) ||
    location.hostname.endsWith('.localhost');
  return (
    <>
      {page && !page.chatgpt_cimd && (
        <div className="mcp-hint">
          <strong>
            {local && !page.mcp_url ? tr('Локальная демостудия') : tr('Вход из ChatGPT недоступен')}
          </strong>
          <p>
            {local && !page.mcp_url
              ? tr(
                  'Здесь можно пройти инструкцию и посмотреть пример. Для подключения откройте «Подключения» в рабочей версии DiLMS по HTTPS. ChatGPT не может войти в эту локальную студию.',
                )
              : tr(
                  'Для подключения нужна рабочая студия с HTTPS и входом через ChatGPT (OAuth с CIMD). Здесь можно изучить шаги и импортировать задания из чата.',
                )}{' '}
            {tr('Пока не создавайте туннель и ключ.')}
          </p>
        </div>
      )}
      <div className="mcp-assistant">
        <p>
          {tr(
            'Вставьте инструкцию в новый чат. ChatGPT поможет с настройкой. Ключ в чат не отправляйте.',
          )}
        </p>
        <CopyValue
          text={instruction}
          label={tr('Скопировать инструкцию для ChatGPT')}
          preview={tr('Показать текст')}
        />
      </div>
      <div className="mcp-steps">
        <div className="stack">
          <Workspace team={team} setTeam={setTeam} />
          <section className="stack">
            <h3>
              <span>2</span>
              {tr(' Подключите свою студию')}
            </h3>
            {direct && (
              <div className="mcp-direct stack">
                <strong>{tr('Без туннеля по HTTPS')}</strong>
                <p>
                  {tr(
                    'Если ChatGPT видит адрес студии, это самый простой способ. Скопируйте ссылку в Server URL и переходите к шагу 3. Ключ OpenAI не нужен.',
                  )}
                </p>
                <CopyValue text={direct} label={tr('Скопировать URL')} />
              </div>
            )}
            {page?.chatgpt_cimd && page.items.some((item) => item.status === 'online') && (
              <p>
                {tr(
                  'Если туннель «В сети» доступен вашему пространству ChatGPT, используйте его ID. Новый ключ не нужен.',
                )}
              </p>
            )}
            {page && (
              <details className="mcp-walkthrough" open={!page.items.length}>
                <summary>{tr('Как создать свой туннель с нуля')}</summary>
                <NewTunnelGuide
                  available={page.server_configured && page.chatgpt_cimd && !page.at_limit}
                  team={team}
                />
              </details>
            )}
            {children}
          </section>
        </div>
        <div className="stack">
          <section className="stack">
            <h3>
              <span>3</span>
              {tr(' Добавьте DiLMS в ChatGPT')}
            </h3>
            <p>
              {tr('Вернитесь в')}{' '}
              <a href={plugins} target="_blank" rel="noreferrer">
                ChatGPT Plugins
              </a>
              {tr('. Введите имя ')}
              <strong>DiLMS</strong>
              {tr(
                '. В разделе Connection оставьте Server URL для подключения по ссылке. Если выбрали туннель, нажмите ',
              )}
              <strong>Tunnel</strong>
              {tr(' и выберите его в списке или вставьте ID.')}
            </p>
            <p>
              {tr(
                'Выберите OAuth с автоматической настройкой CIMD. Если видны Default scopes и Base scopes, укажите только ',
              )}
              <strong>drafts</strong>
              {tr('. Прочитайте предупреждение. Если согласны, нажмите')}
              <strong> Create as a plugin</strong>
              {tr(', установите плагин и подключите его.')}
            </p>
            <p>
              {tr(
                'Войдите в DiLMS как преподаватель в том же браузере. Сверьте аккаунт и адрес ресурса, затем подтвердите доступ к черновикам. Если прав больше, нажмите «Только черновики».',
              )}
            </p>
            <details className="mcp-guide">
              <summary>{tr('Как не входить каждые 15 минут')}</summary>
              <p>
                {tr('Для продления до 30 дней запросите ')}
                <strong>drafts offline_access</strong>
                {tr(
                  '. Подтвердите продление, только если в списке нет других прав. Отозвать доступ можно в «Моих подключениях».',
                )}
              </p>
            </details>
          </section>
          <section className="stack">
            <h3>
              <span>4</span>
              {tr(' Проверьте в новом чате')}
            </h3>
            <CopyValue text={check} label={tr('Скопировать проверку')} />
            <p>
              {tr('Ожидаемый ответ — ')}
              <strong>teacher</strong>
              {tr(' и только ')}
              <strong>drafts</strong>
              {tr(
                '. Статус «В сети» показывает связь с туннелем. Нажмите «Обновить статус», чтобы увидеть выданный доступ в «Моих подключениях».',
              )}
            </p>
            {page?.chatgpt_cimd && <OAuthScopes key={String(team)} />}
          </section>
          {onImport && (
            <p>
              {tr('Если нет пункта Add custom MCP server или вы работаете локально,')}{' '}
              <button type="button" className="link" onClick={onImport}>
                {tr('импортируйте JSON из чата')}
              </button>
            </p>
          )}
        </div>
      </div>
    </>
  );
}
