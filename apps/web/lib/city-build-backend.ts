import { CreatorError } from "./creator-error";
import { modalAuthHeaders, modalUrl } from "./modal";

/** A request to the city builder. It throws when there is no builder or no connection. */
export async function cityBackend(path: string, init: RequestInit = {}, timeout = 30_000): Promise<Response> {
  const base = process.env.MODAL_API_URL;
  if (!base) throw new CreatorError("The builder is not set up", 503);
  return fetch(modalUrl(base, `/city/${path}`), {
    ...init,
    cache: "no-store",
    headers: { ...modalAuthHeaders(), ...(init.body ? { "Content-Type": "application/json" } : {}) },
    signal: AbortSignal.timeout(timeout),
  });
}

export async function cityBackendJson(path: string, init?: RequestInit, timeout?: number): Promise<unknown> {
  const response = await cityBackend(path, init, timeout);
  if (!response.ok) throw new CreatorError("The builder is not available", 503);
  return response.json();
}
