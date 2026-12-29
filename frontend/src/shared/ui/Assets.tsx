import { tr } from '../i18n';
import { Paperclip } from 'lucide-react';
import type { Read } from '../api/client';
export function Assets({ items }: { items: Read<'/api/v2/assignments/{assignment_id}'>['assets'] }) {
  return (
    <>
      {items.map((file) => {
        const url = '/api/v2/assets/' + file.id;
        return (
          <div key={file.id} className="stack">
            {file.mime.startsWith('audio/') && <audio controls preload="none" src={url} />}
            {file.mime.startsWith('image/') && <img loading="lazy" src={url} alt={file.filename} />}
            <a className="inline" href={url} target="_blank" rel="noreferrer">
              <Paperclip size={15} />
              {file.filename}
            </a>
          </div>
        );
      })}
    </>
  );
}
export function Attach({ onSelect }: { onSelect?: (files: File[]) => void }) {
  return (
    <label>
      {tr('Вложения')}
      <input
        name="attachments"
        type="file"
        multiple
        accept="application/pdf,image/jpeg,image/png,image/webp"
        onChange={(event) => onSelect?.(Array.from(event.currentTarget.files ?? []))}
      />
      <small>{tr('До пяти изображений или PDF, всего до 10 МиБ')}</small>
    </label>
  );
}
