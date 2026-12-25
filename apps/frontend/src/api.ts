import type { State } from "./types";
export const requestId = () =>
  crypto.randomUUID?.() ??
  Array.from(crypto.getRandomValues(new Uint8Array(16)), (x) =>
    x.toString(16).padStart(2, "0"),
  ).join("");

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
  const send = () =>
    fetch("/api/" + path + "/", {
      method: body ? "POST" : "GET",
      credentials: "same-origin",
      cache: "no-store",
      headers: {
        "X-CSRFToken": token,
        ...(body && !form ? { "Content-Type": "application/json" } : {}),
      },
      body: form ? body : body ? JSON.stringify(body) : undefined,
    });
  // Session rotation closes live sockets before Set-Cookie arrives. Other tabs
  // may fetch concurrently, but must not use the old cookie during that swap.
  const res = navigator.locks
    ? await navigator.locks.request(
        "dilms-session",
        { mode: path === "change-password" ? "exclusive" : "shared" },
        send,
      )
    : await send();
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
