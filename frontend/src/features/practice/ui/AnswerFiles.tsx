import { tr } from '../../../shared/i18n';
import { useRef } from 'react';
import { Paperclip } from 'lucide-react';

const formats = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'];
const mib = 1024 * 1024;
const maxCount = 5;
const maxSize = 10 * mib;

export function attachmentIssue(files: File[]) {
  if (files.length > maxCount) return tr('Оставьте не больше пяти файлов.');
  if (files.some((file) => !file.size)) return tr('Уберите пустые файлы.');
  if (
    files.some((file) =>
      file.type ? !formats.includes(file.type) : !/\.(pdf|jpe?g|png|webp)$/i.test(file.name),
    )
  )
    return tr('Уберите файлы других форматов. Подойдут JPG, PNG, WebP и PDF.');
  if (files.reduce((total, file) => total + file.size, 0) > maxSize)
    return tr('Вложения больше 10 МиБ. Уберите часть файлов.');
  return '';
}

export function AnswerFiles({
  files,
  attach,
  label = tr('Файлы к ответу'),
}: {
  files: File[];
  attach: (files: File[]) => void;
  label?: string;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="stack">
      <div className="inline">
        <button
          type="button"
          className="quiet"
          disabled={files.length >= maxCount}
          onClick={() => input.current?.click()}
        >
          <Paperclip aria-hidden size={16} />
          {tr(' Добавить фото или PDF')}
        </button>
        <input
          ref={input}
          aria-label={tr('Вложения')}
          hidden
          name="attachments"
          type="file"
          multiple
          accept={[...formats, '.pdf', '.jpg', '.jpeg', '.png', '.webp'].join(',')}
          onChange={(event) => {
            const picker = event.currentTarget;
            if (picker.files?.length) attach([...files, ...picker.files]);
            picker.value = '';
          }}
        />
        <small>{tr('До пяти файлов, всего до 10 МиБ · JPG, PNG, WebP или PDF')}</small>
      </div>
      {!!files.length && (
        <ul aria-label={label}>
          {files.map((file, index) => (
            <li className="inline between" key={index}>
              <span>
                {file.name} · {Math.ceil(file.size / 1024)}
                {tr(' КиБ')}
              </span>
              <button
                type="button"
                className="link"
                aria-label={tr('Убрать ') + file.name}
                onClick={() => attach(files.filter((_, position) => position !== index))}
              >
                {tr('Убрать')}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
