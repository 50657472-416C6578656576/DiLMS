import type { ReactNode } from 'react';
import type { Read } from '../../../shared/api/client';
import { CopyValue } from './CopyValue';

export const platform = 'https://platform.openai.com/settings/organization/tunnels';
export const keys = 'https://platform.openai.com/settings/organization/api-keys';
const plugins = 'https://chatgpt.com/plugins';
const guide = 'https://developers.openai.com/api/docs/guides/secure-mcp-tunnels';
const check = '@DiLMS вызови только get_workspace без аргументов. Покажи только role и permissions.';

// Keep the clipboard payload independent of account, connection and form data.
const instruction = `Помоги мне подключить DiLMS к ChatGPT через защищённый туннель. Я преподаватель. Общайся со мной по-русски.
Если у тебя есть доступ к браузеру, самостоятельно пройди доступные шаги в открытой вкладке DiLMS → Подключения, ChatGPT и OpenAI Platform. Иначе веди меня по одному действию и жди результата. Сверяйся с ${guide}.
Оставь мне вход, коды, создание и ввод ключа, подтверждение изменений, предупреждений и выдачи доступа. Перед этими шагами передай мне управление и дождись продолжения. Не проси и не считывай пароли, ключи, токены или коды. Не отправляй их в чат и не сохраняй в снимках экрана или файлах. Не открывай уроки, ответы, личные заметки или черновики. Не меняй чужие настройки и существующие связи.

1. В ${plugins} проверь нужное рабочее пространство и наличие уже установленного DiLMS. Если он есть, помоги подключиться и перейди к проверке. Для новой настройки найди «+» → Add custom MCP server. Если опции нет, объясни, какие права запросить, и предложи импорт JSON в DiLMS → Подключения → Предложения → Импортировать из чата. Если DiLMS сообщает о недоступности OAuth, остановись и подскажи, что уточнить у администратора.
2. Проверь, есть ли подходящий плагин DiLMS и доступный туннель в сети для этого пространства. Используй готовые, без нового ключа. Для выбора нужны Tunnels Read + Use. Если туннеля нет и доступен прямой HTTPS, предложи подключиться по URL без ключа через «Без туннеля по HTTPS». Для нового туннеля сначала проверь, что DiLMS разрешает добавление. Помоги подготовить новый в моей организации на ${platform} с Tunnels Read + Manage и связать его с нужным рабочим пространством ChatGPT. Перенеси Tunnel ID в «Добавить туннель». Отдельный ограниченный ключ проекта только с Tunnels Read + Use я создам самостоятельно на ${keys} и введу только в защищённое поле DiLMS. Запуск на сервере автоматический, на мой компьютер ничего не устанавливай.
3. Для туннеля обнови статус, дождись «В сети» и в ChatGPT Plugins выбери DiLMS → Connection → Tunnel с тем же ID. При прямом подключении выбери URL студии из DiLMS. В обоих случаях используй OAuth с автоматическим CIMD. Для первой проверки в Default scopes и Base scopes укажи только drafts. Помоги создать и подключить плагин. Я проверю свой аккаунт преподавателя в том же браузере и подтвержу только черновики в DiLMS. Если запрошены дополнительные права, напомни мне выбрать «Только черновики».
4. В новом чате проведи или предложи мне выполнить единственную проверку «${check}» Ожидается role = teacher и permissions = ["drafts"]. Не создавай материалы и не выдавай задания. Объясни, что без продления вход действует 15 минут. Если я захочу продление до 30 дней, помоги дополнительно запросить offline_access без доступа к урокам. Считай настройку успешной только по реальному результату проверки. Если что-то недоступно, сообщи, что удалось проверить, где остановились и что делать дальше, без секретов.`;

export function ChatGPTSetup({
  page,
  onImport,
  children,
}: {
  page: Read<'/api/v2/tunnels'> | undefined;
  onImport: (() => void) | undefined;
  children: ReactNode;
}) {
  return (
    <>
      <div className="mcp-assistant">
        <p>Вставьте инструкцию в новый чат. ChatGPT поможет с настройкой. Ключ в чат не отправляйте.</p>
        <CopyValue
          text={instruction}
          label="Скопировать инструкцию для ChatGPT"
          preview="Показать текст"
        />
      </div>
      <div>
        <p>
          Сначала откройте{' '}
          <a href={plugins} target="_blank" rel="noreferrer">
            ChatGPT Plugins
          </a>{' '}
          → «+» → <strong>Add custom MCP server</strong> в нужном рабочем пространстве.
        </p>
        <small>
          Нет такого пункта? Проверьте права в ChatGPT или{' '}
          {onImport ? (
            <button type="button" className="link" onClick={onImport}>
              импортируйте JSON из чата
            </button>
          ) : (
            'выберите «Предложения» → «Импортировать из чата»'
          )}
          .
        </small>
      </div>
      {page?.chatgpt_cimd === false && (
        <p className="notice">
          Автоматическая настройка OAuth для ChatGPT недоступна. Попросите администратора DiLMS включить
          CIMD, затем обновите статус.
        </p>
      )}
      <div className="mcp-steps">
        <section className="stack">
          <h3>
            <span>1</span> Выберите туннель
          </h3>
          {page && page.items.length > 0 && (
            <p>
              Если туннель «В сети» доступен вашему рабочему пространству, скопируйте его ID. Новый ключ
              не нужен.
            </p>
          )}
          {children}
          {page?.chatgpt_cimd && page.mcp_url && (
            <details className="mcp-guide">
              <summary>Без туннеля по HTTPS</summary>
              <p>
                Для прямого подключения выберите URL вместо Tunnel и используйте тот же вход через OAuth.
              </p>
              <CopyValue text={page.mcp_url} label="Скопировать URL" />
            </details>
          )}
        </section>
        <div className="stack">
          <section className="stack">
            <h3>
              <span>2</span> Добавьте DiLMS в ChatGPT
            </h3>
            <p>
              В ChatGPT Plugins укажите имя <strong>DiLMS</strong>. Для туннеля дождитесь статуса «В
              сети», выберите <strong>Connection → Tunnel</strong> и вставьте ID. Нужны права Tunnels
              Read и Use.
            </p>
            <p>
              Выберите OAuth с автоматической настройкой CIMD. В Default scopes и Base scopes оставьте
              только <strong>drafts</strong> для первой проверки. Создайте и подключите плагин.
            </p>
            <p>
              В том же браузере войдите в DiLMS как преподаватель. Проверьте аккаунт и подтвердите доступ
              только к черновикам. Если прав больше, нажмите «Только черновики».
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
              <span>3</span> Проверьте в новом чате
            </h3>
            <CopyValue text={check} label="Скопировать проверку" />
            <p>
              Ожидаемый ответ — <strong>teacher</strong> и только <strong>drafts</strong>. Статус «В
              сети» показывает связь с туннелем. Нажмите «Обновить статус», чтобы увидеть выданный доступ
              в «Моих подключениях».
            </p>
          </section>
        </div>
      </div>
    </>
  );
}

export function NewTunnelGuide() {
  return (
    <p>
      В своей организации на{' '}
      <a href={platform} target="_blank" rel="noreferrer">
        OpenAI Platform
      </a>{' '}
      создайте туннель с правами Tunnels Read и Manage. Свяжите его с нужным рабочим пространством
      ChatGPT и скопируйте Tunnel ID. DiLMS запустит туннель на сервере автоматически.{' '}
      <a href={guide} target="_blank" rel="noreferrer">
        Инструкция OpenAI
      </a>
    </p>
  );
}
