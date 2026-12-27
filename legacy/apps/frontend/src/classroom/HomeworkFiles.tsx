import { Download, Paperclip, X } from "lucide-react";
import type { Block } from "../types";
import { ErrorBox } from "./common";
import {
  maxFiles,
  maxUploadMiB,
  uploadIssue,
  uploadTypes,
} from "./homeworkUpload";
import "./homework-files.css";

function sizeLabel(bytes: number) {
  return bytes >= 1024 * 1024
    ? (bytes / (1024 * 1024)).toLocaleString("ru-RU", {
        maximumFractionDigits: 1,
      }) + " МБ"
    : Math.ceil(bytes / 1024) + " КБ";
}

export function HomeworkFiles({
  files,
  change,
  answer = false,
  disabled,
}: {
  files: File[];
  change: (files: File[]) => void;
  answer?: boolean;
  disabled: boolean;
}) {
  const title = answer ? "Файлы к ответу" : "Файлы к заданию";
  return (
    <div className="cr-stack cr-close-stack cr-files">
      <div className="cr-row">
        <label className="cr-button cr-add-files">
          <Paperclip aria-hidden="true" size={16} />
          {title}
          <input
            aria-label={title}
            type="file"
            name="attachments"
            multiple
            disabled={disabled}
            accept={uploadTypes}
            onChange={(event) => {
              const input = event.currentTarget;
              if (input.files?.length) change([...files, ...input.files]);
              input.value = "";
            }}
          />
        </label>
        <small className="cr-muted">
          До {maxFiles} файлов · {maxUploadMiB} МБ всего
          {(!answer || files.length > 0) && " · PDF, JPG, PNG или WebP"}
        </small>
      </div>
      {files.length > 0 && (
        <>
          <ul className="cr-files-list">
            {files.map((file, i) => (
              <li key={i}>
                <span>{file.name}</span>
                <small className="cr-muted">{sizeLabel(file.size)}</small>
                <button
                  type="button"
                  disabled={disabled}
                  aria-label={"Убрать " + file.name}
                  className="cr-button cr-icon"
                  onClick={() => change(files.filter((_, n) => n !== i))}
                >
                  <X size={16} />
                </button>
              </li>
            ))}
          </ul>
          <ErrorBox message={uploadIssue(files)} />
          {answer && (
            <small className="cr-muted" role="status">
              Файлы отправятся вместе с ответом. В черновике они не сохраняются.
            </small>
          )}
        </>
      )}
    </div>
  );
}

export function Downloads({
  files,
  title,
}: {
  files: Block["attachments"];
  title: string;
}) {
  if (!files?.length) return null;
  return (
    <div className="cr-stack cr-close-stack cr-files">
      <strong>{title}</strong>
      <ul className="cr-files-list">
        {files.map((file) => (
          <li key={file.url}>
            <a
              href={file.url}
              download={file.name}
              aria-label={"Скачать " + file.name}
            >
              <Download size={16} aria-hidden="true" />
              <span>{file.name}</span>
            </a>
            <small className="cr-muted">{sizeLabel(file.size)}</small>
          </li>
        ))}
      </ul>
    </div>
  );
}
