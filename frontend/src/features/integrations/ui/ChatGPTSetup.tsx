import { useState, type ReactNode } from 'react';
import type { Read } from '../../../shared/api/client';
import { check, guide, instruction, keys, platform, plugins } from '../model/setupInstruction';
import { CopyValue } from './CopyValue';

function Workspace({ team, setTeam }: { team: boolean; setTeam: (value: boolean) => void }) {
  return (
    <section className="stack">
      <h3>
        <span>1</span> Выберите пространство ChatGPT
      </h3>
      <div className="inline mcp-choice" role="group" aria-label="Для какого пространства показать шаги">
        <button type="button" className="quiet" aria-pressed={!team} onClick={() => setTeam(false)}>
          Личное
        </button>
        <button type="button" className="quiet" aria-pressed={team} onClick={() => setTeam(true)}>
          Пространство команды
        </button>
      </div>
      <p aria-live="polite">
        {team
          ? 'В меню профиля ChatGPT выберите команду и запомните название. Проверьте, что вам разрешено добавлять свои MCP-серверы. Если такого права нет, можно выбрать личное пространство.'
          : 'В меню профиля ChatGPT выберите личное пространство. Создавать команду не нужно. Если потребуется туннель, войдите в OpenAI Platform под тем же аккаунтом и выберите его личную организацию.'}
      </p>
      <p>
        Откройте{' '}
        <a href={plugins} target="_blank" rel="noreferrer">
          ChatGPT Plugins
        </a>{' '}
        в браузере. Если DiLMS уже есть, сверьте Server URL или Tunnel ID с этой студией. При совпадении
        подключите плагин и перейдите к проверке. Иначе оставьте его без изменений и выберите
        <strong> «+» → Add custom MCP server</strong>. Оставьте вкладку открытой.
      </p>
    </section>
  );
}

const readScopes = {
  'lessons:read': 'Читать материалы и расписание',
  'answers:read': 'Читать сданные ответы учеников',
  'notes:read': 'Читать личные заметки к урокам',
  'profile_notes:read': 'Читать личные записи в карточках учеников',
};

function OAuthScopes() {
  const [selected, setSelected] = useState<string[]>([]);
  const scopes = ['drafts', ...Object.keys(readScopes).filter((key) => selected.includes(key))].join(
    ', ',
  );
  return (
    <details className="mcp-guide">
      <summary>Дополнительные права ChatGPT после проверки</summary>
      <div className="mcp-direct stack">
        <p>
          Для первой проверки достаточно drafts. Если позже понадобится чтение, выберите только нужные
          права для поля Base scopes. Ответы и заметки могут содержать персональные данные.
        </p>
        <fieldset>
          <legend>Для доступа к ответам и заметкам нужны материалы</legend>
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
        <CopyValue key={scopes} text={scopes} label="Скопировать Base scopes" />
        <small>
          Копирование не меняет доступ. Подключите плагин заново и проверьте список прав в DiLMS перед
          подтверждением.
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
          Это пример. Выполняйте следующие действия только в студии, где доступна кнопка «Добавить
          туннель».
        </p>
      )}
      <ol>
        <li>
          Откройте{' '}
          <a href={platform} target="_blank" rel="noreferrer">
            Туннели OpenAI Platform
          </a>
          . Выберите {team ? 'организацию команды' : 'личную организацию'}, создайте туннель и задайте
          имя, например «Мой DiLMS». Для этого нужны права Tunnels Read и Manage.
        </li>
        <li>
          В настройках туннеля укажите организацию Platform и добавьте именно то
          <strong> рабочее пространство ChatGPT</strong>, которое выбрали в первом шаге. Сохраните
          изменения и скопируйте <strong>Tunnel ID</strong>.
        </li>
        <li>
          {available ? (
            <>
              В той же организации создайте{' '}
              <a href={keys} target="_blank" rel="noreferrer">
                ключ проекта
              </a>
            </>
          ) : (
            <>Для запуска понадобится отдельный ключ проекта из той же организации</>
          )}{' '}
          с доступом <strong>Restricted → Tunnels → Read и Use</strong>. Остальные права отключите.
        </li>
        <li>
          В DiLMS нажмите «Добавить туннель», вставьте ID и ключ, нажмите «Добавить». DiLMS запустит
          туннель на сервере. Дождитесь статуса «В сети».
        </li>
      </ol>
      <details className="mcp-guide">
        <summary>Пример заполнения и проверка привязки</summary>
        <dl className="mcp-example">
          <dt>Организация в Platform</dt>
          <dd>
            {team
              ? 'Организация команды с правом управления туннелями'
              : 'Личная организация того же аккаунта'}
          </dd>
          <dt>Пространство в ChatGPT</dt>
          <dd>{team ? 'Пространство вашей команды из шага 1' : 'Личное пространство преподавателя'}</dd>
          <dt>Название туннеля в DiLMS</dt>
          <dd>Мой DiLMS</dd>
          <dt>ID из OpenAI</dt>
          <dd>Значение tunnel_… из карточки туннеля</dd>
          <dt>Куда вставлять ключ</dt>
          <dd>Только в защищённом поле рабочей студии</dd>
        </dl>
        <p>
          Нет ID в списке ChatGPT? Проверьте привязку пространства в Platform и права Tunnels Read и Use.
          Одной организации недостаточно. Если пространство не предлагается, проверьте аккаунт и право
          управлять туннелями в нём.{' '}
          <a href={guide} target="_blank" rel="noreferrer">
            Инструкция OpenAI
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
            {local && !page.mcp_url ? 'Локальная демостудия' : 'Вход из ChatGPT недоступен'}
          </strong>
          <p>
            {local && !page.mcp_url
              ? 'Здесь можно пройти инструкцию и посмотреть пример. Для подключения откройте «Подключения» в рабочей версии DiLMS по HTTPS. ChatGPT не может войти в эту локальную студию.'
              : 'Для подключения нужна рабочая студия с HTTPS и входом через ChatGPT (OAuth с CIMD). Здесь можно изучить шаги и импортировать задания из чата.'}{' '}
            Пока не создавайте туннель и ключ.
          </p>
        </div>
      )}
      <div className="mcp-assistant">
        <p>Вставьте инструкцию в новый чат. ChatGPT поможет с настройкой. Ключ в чат не отправляйте.</p>
        <CopyValue
          text={instruction}
          label="Скопировать инструкцию для ChatGPT"
          preview="Показать текст"
        />
      </div>
      <div className="mcp-steps">
        <div className="stack">
          <Workspace team={team} setTeam={setTeam} />
          <section className="stack">
            <h3>
              <span>2</span> Подключите свою студию
            </h3>
            {direct && (
              <div className="mcp-direct stack">
                <strong>Без туннеля по HTTPS</strong>
                <p>
                  Если ChatGPT видит адрес студии, это самый простой способ. Скопируйте ссылку в Server
                  URL и переходите к шагу 3. Ключ OpenAI не нужен.
                </p>
                <CopyValue text={direct} label="Скопировать URL" />
              </div>
            )}
            {page?.chatgpt_cimd && page.items.some((item) => item.status === 'online') && (
              <p>
                Если туннель «В сети» доступен вашему пространству ChatGPT, используйте его ID. Новый
                ключ не нужен.
              </p>
            )}
            {page && (
              <details className="mcp-walkthrough" open={!page.items.length}>
                <summary>Как создать свой туннель с нуля</summary>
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
              <span>3</span> Добавьте DiLMS в ChatGPT
            </h3>
            <p>
              Вернитесь в{' '}
              <a href={plugins} target="_blank" rel="noreferrer">
                ChatGPT Plugins
              </a>
              . Введите имя <strong>DiLMS</strong>. В разделе Connection оставьте Server URL для
              подключения по ссылке. Если выбрали туннель, нажмите <strong>Tunnel</strong> и выберите его
              в списке или вставьте ID.
            </p>
            <p>
              Выберите OAuth с автоматической настройкой CIMD. Если видны Default scopes и Base scopes,
              укажите только <strong>drafts</strong>. Прочитайте предупреждение. Если согласны, нажмите
              <strong> Create as a plugin</strong>, установите плагин и подключите его.
            </p>
            <p>
              Войдите в DiLMS как преподаватель в том же браузере. Сверьте аккаунт и адрес ресурса, затем
              подтвердите доступ к черновикам. Если прав больше, нажмите «Только черновики».
            </p>
            <details className="mcp-guide">
              <summary>Как не входить каждые 15 минут</summary>
              <p>
                Для продления до 30 дней запросите <strong>drafts offline_access</strong>. Подтвердите
                продление, только если в списке нет других прав. Отозвать доступ можно в «Моих
                подключениях».
              </p>
            </details>
          </section>
          <section className="stack">
            <h3>
              <span>4</span> Проверьте в новом чате
            </h3>
            <CopyValue text={check} label="Скопировать проверку" />
            <p>
              Ожидаемый ответ — <strong>teacher</strong> и только <strong>drafts</strong>. Статус «В
              сети» показывает связь с туннелем. Нажмите «Обновить статус», чтобы увидеть выданный доступ
              в «Моих подключениях».
            </p>
            {page?.chatgpt_cimd && <OAuthScopes key={String(team)} />}
          </section>
          {onImport && (
            <p>
              Если нет пункта Add custom MCP server или вы работаете локально,{' '}
              <button type="button" className="link" onClick={onImport}>
                импортируйте JSON из чата
              </button>
            </p>
          )}
        </div>
      </div>
    </>
  );
}
