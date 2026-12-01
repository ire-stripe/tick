import type { TickerHeadline } from "@/components/GlobalTicker";

const RECENT_MS = 72 * 60 * 60 * 1000;

function getPublicHeaders(key: string): Record<string, string> | null {
  if (key.startsWith("sb_publishable_")) return { apikey: key };

  // Legacy browser keys use the anon JWT for both the gateway and PostgREST.
  try {
    const [, payload] = key.split(".");
    const claims = JSON.parse(atob(payload.replace(/-/g, "+").replace(/_/g, "/")));
    if (claims?.role === "anon") return { apikey: key, Authorization: `Bearer ${key}` };
  } catch {
    // No public credential configured. Let the ticker render its existing fallback.
  }
  return null;
}

/** Read only the existing public ticker feed. Do not load URLs, briefings, or sessions. */
export async function loadPreviewHeadlines(signal: AbortSignal): Promise<TickerHeadline[]> {
  const projectUrl = import.meta.env.VITE_SUPABASE_URL;
  const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
  if (!projectUrl || !key) return [];
  const headers = getPublicHeaders(key);
  if (!headers) return [];

  try {
    const endpoint = new URL("/rest/v1/articles", projectUrl);
    if (endpoint.protocol !== "https:") return [];
    endpoint.search = new URLSearchParams({
      select: "id,title,is_breaking",
      global_ticker: "eq.true",
      ticker_source: "eq.true",
      or: "(language.eq.en,language.is.null)",
      published_at: `gte.${new Date(Date.now() - RECENT_MS).toISOString()}`,
      order: "published_at.desc",
      limit: "80",
    }).toString();
    const response = await fetch(endpoint, {
      headers,
      method: "GET",
      credentials: "omit",
      redirect: "error",
      signal,
    });
    if (!response.ok) return [];
    const rows: unknown = await response.json();
    if (!Array.isArray(rows)) return [];
    const seen = new Set<string>();
    const headlines: TickerHeadline[] = [];
    for (const row of rows) {
      if (typeof row?.id !== "string" || typeof row.title !== "string") continue;
      const title = row.title.trim();
      const normalized = title.toLowerCase().replace(/\s+/g, " ");
      if (!normalized || seen.has(normalized)) continue;
      seen.add(normalized);
      headlines.push({ id: row.id, title, is_breaking: row.is_breaking === true });
      if (headlines.length === 8) break;
    }
    return headlines;
  } catch {
    return [];
  }
}
