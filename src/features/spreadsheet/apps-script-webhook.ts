type WebhookResult = { ok: boolean; message?: string };

async function post(
  url: string,
  body: Record<string, unknown>,
  fetchImpl: typeof fetch,
): Promise<{ status: number; ok: boolean; error?: string }> {
  const response = await fetchImpl(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok) return { status: response.status, ok: false };

  const data = await response.json().catch(() => null);
  if (!data || data.ok !== true) {
    return {
      status: response.status,
      ok: false,
      error: String(data?.error ?? "Unexpected webhook response"),
    };
  }
  return { status: response.status, ok: true };
}

/**
 * Secret dihantar dalam body supaya tidak masuk ke log URL.
 * Apps Script versi lama hanya membaca ?secret= dan membalas "Unauthorized"
 * tanpa menulis apa-apa, jadi cubaan kedua tidak menghasilkan rekod berganda.
 * Buang fallback ini selepas Apps Script live dikemas kini.
 */
export async function postToAppsScript(
  config: { url: string; secret: string },
  payload: Record<string, unknown>,
  label: string,
  fetchImpl: typeof fetch = fetch,
): Promise<WebhookResult> {
  try {
    let result = await post(config.url, { ...payload, secret: config.secret }, fetchImpl);
    if (!result.ok && result.error === "Unauthorized") {
      result = await post(
        `${config.url}?secret=${encodeURIComponent(config.secret)}`,
        payload,
        fetchImpl,
      );
    }
    if (result.ok) return { ok: true };
    return { ok: false, message: result.error ?? `${label} failed: ${result.status}` };
  } catch (error) {
    return {
      ok: false,
      message: error instanceof Error ? error.message : `${label} failed`,
    };
  }
}
