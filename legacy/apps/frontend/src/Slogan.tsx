import { useState } from "react";

export function Slogan({
  text,
  preview = false,
}: {
  text: string;
  preview?: boolean;
}) {
  if (!text) return null;
  const Tag = preview ? "div" : "h1";
  const accent = text.match(/[.!?…]+$/)?.[0];
  return (
    <Tag
      className="ui-slogan"
      data-long={text.length > 36 || undefined}
      dir="auto"
    >
      {accent ? (
        <>
          {text.slice(0, -accent.length)}
          <span>{accent}</span>
        </>
      ) : (
        text
      )}
    </Tag>
  );
}

export function SloganField({
  value,
  original,
}: {
  value: string;
  original?: string;
}) {
  const [text, setText] = useState(value);
  const [preview, showPreview] = useState(false);
  return (
    <div className="ui-slogan-field">
      <label>
        Слоган на странице входа
        <textarea
          name="slogan"
          rows={2}
          maxLength={80}
          value={text}
          onChange={(event) => setText(event.target.value)}
          aria-describedby="slogan-help"
        />
      </label>
      <small id="slogan-help">
        До 80 символов. Оставьте поле пустым, чтобы скрыть слоган.
      </small>
      <div className="ui-between">
        <button
          type="button"
          className="ui-link"
          aria-expanded={preview}
          aria-controls="slogan-preview"
          onClick={() => showPreview(!preview)}
        >
          {preview ? "Скрыть предпросмотр" : "Предпросмотр"}
        </button>
        {original && text !== original && (
          <button
            type="button"
            className="ui-link"
            onClick={() => setText(original)}
          >
            Вернуть исходный слоган
          </button>
        )}
      </div>
      <div id="slogan-preview" className="ui-welcome" hidden={!preview}>
        {text.trim() ? (
          <>
            <span lang="en">English studio</span>
            <Slogan text={text.trim()} preview />
          </>
        ) : (
          "Слоган скрыт"
        )}
      </div>
    </div>
  );
}
