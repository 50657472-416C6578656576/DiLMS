export const uploadTypes = ".pdf,.jpg,.jpeg,.png,.webp";
export const maxFiles = 5;
export const maxUploadMiB = 10;

export function uploadIssue(files: File[]) {
  if (files.length > maxFiles) return `Оставьте не более ${maxFiles} файлов.`;
  if (files.some((file) => !file.size)) return "Уберите пустые файлы.";
  if (
    files.some(
      (file) =>
        !uploadTypes
          .split(",")
          .some((ext) => file.name.toLowerCase().endsWith(ext)),
    )
  )
    return "Подойдут только PDF, JPG, PNG или WebP. Уберите файлы других форматов.";
  if (
    files.reduce((total, file) => total + file.size, 0) >
    maxUploadMiB * 1024 * 1024
  )
    return `Общий размер файлов превышает ${maxUploadMiB} МБ. Уберите часть файлов.`;
  return "";
}

export function withAttachments(payload: object, files: File[]) {
  if (!files.length) return payload;
  const form = new FormData();
  form.set("payload", JSON.stringify(payload));
  for (const file of files) form.append("attachments", file);
  return form;
}
