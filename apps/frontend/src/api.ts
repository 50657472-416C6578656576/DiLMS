import type { State } from "./types";
export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
export async function api<T = State>(
  path: string,
  body?: object | FormData,
): Promise<T> {
  const form = body instanceof FormData;
  const token =
    document.cookie
      .split("; ")
      .find((x) => x.startsWith("csrftoken="))
      ?.split("=")[1] || "";
  const res = await fetch("/api/" + path + "/", {
    method: body ? "POST" : "GET",
    credentials: "same-origin",
    cache: "no-store",
    headers: {
      "X-CSRFToken": token,
      ...(body && !form ? { "Content-Type": "application/json" } : {}),
    },
    body: form ? body : body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data)
    throw new ApiError(
      res.status,
      data?.error ||
        data?.detail ||
        (res.status === 413
          ? "Слишком большой файл"
          : "Ошибка соединения. Обновите страницу."),
    );
  return data as T;
}
