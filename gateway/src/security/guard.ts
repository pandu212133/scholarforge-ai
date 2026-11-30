export interface Env {
  ALLOWED_ORIGINS?: string;
  NVIDIA_API_KEY?: string;
  GATEWAY_ACCESS_TOKEN?: string;
}

export const MAX_BODY_BYTES = 512 * 1024;
const rateBuckets = new Map<string, { count: number; resetAt: number }>();

export function isAllowedOrigin(origin: string | null, env: Env): boolean {
  if (!origin) return true; // Non-browser curl/health checks
  try {
    const u = new URL(origin);
    if (u.hostname === 'localhost' || u.hostname === '127.0.0.1') return true;
    const configured = (env.ALLOWED_ORIGINS || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (configured.length > 0) {
      return configured.includes(origin);
    }
    return u.protocol === 'https:' && (u.hostname.endsWith('.github.io') || u.hostname.endsWith('.workers.dev'));
  } catch {
    return false;
  }
}

export function corsHeaders(origin: string | null, env: Env): Record<string, string> {
  const allowed = isAllowedOrigin(origin, env);
  const allowOrigin = allowed && origin ? origin : 'https://localhost';
  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers':
      'Content-Type, Authorization, X-Gateway-Token, X-Search-Provider, X-Search-Key, X-Search-Cx, X-Searxng-Url',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
    'X-Content-Type-Options': 'nosniff',
  };
}

export function jsonResponse(
  data: unknown,
  status = 200,
  origin: string | null = null,
  env: Env = {},
): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...corsHeaders(origin, env),
    },
  });
}

export function checkRateLimit(clientKey: string, limit = 60, windowMs = 60_000): boolean {
  const now = Date.now();
  const bucket = rateBuckets.get(clientKey);
  if (!bucket || now >= bucket.resetAt) {
    rateBuckets.set(clientKey, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (bucket.count >= limit) return false;
  bucket.count += 1;
  return true;
}

const PRIVATE_HOST_RE =
  /^(localhost|127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|169\.254\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|0\.0\.0\.0|\[::1?\]|.*\.local|.*\.internal)$/i;

export function validateSafeExternalUrl(rawUrl: string): URL {
  let u: URL;
  try {
    u = new URL(String(rawUrl || '').trim());
  } catch {
    throw new Error('Invalid external URL.');
  }
  if (u.protocol !== 'https:') {
    throw new Error('Only HTTPS external URLs are permitted.');
  }
  if (u.username || u.password) {
    throw new Error('URLs containing embedded credentials are blocked.');
  }
  if (u.port && u.port !== '443') {
    throw new Error('Non-standard ports are blocked.');
  }
  if (PRIVATE_HOST_RE.test(u.hostname)) {
    throw new Error('Private or loopback network destinations are blocked (SSRF guard).');
  }
  return u;
}

export async function safeFetchExternal(
  rawUrl: string,
  init: RequestInit = {},
  maxRedirects = 3,
): Promise<Response> {
  let currentUrl = validateSafeExternalUrl(rawUrl).toString();
  for (let hop = 0; hop <= maxRedirects; hop++) {
    const res = await fetch(currentUrl, {
      ...init,
      redirect: 'manual',
      signal: init.signal || AbortSignal.timeout(12_000),
      headers: {
        'User-Agent': 'ScholarForgeAI/1.0 (Research Retrieval)',
        ...(init.headers || {}),
      },
    });
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get('location');
      if (!loc) throw new Error('Redirect without Location header blocked.');
      const next = new URL(loc, currentUrl).toString();
      currentUrl = validateSafeExternalUrl(next).toString();
      continue;
    }
    return res;
  }
  throw new Error('Too many redirects.');
}

export function extractReadableHtmlText(html: string): { title: string; text: string } {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? titleMatch[1].replace(/\s+/g, ' ').trim() : '';

  const stripped = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<nav[\s\S]*?<\/nav>/gi, ' ')
    .replace(/<footer[\s\S]*?<\/footer>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim();

  return { title, text: stripped.slice(0, 18_000) };
}

export async function readBoundedJsonBody<T = Record<string, unknown>>(req: Request): Promise<T> {
  const lenHeader = Number(req.headers.get('content-length') || 0);
  if (lenHeader > MAX_BODY_BYTES) {
    throw new Error('Request payload exceeds 512 KB limit.');
  }
  const text = await req.text();
  if (text.length > MAX_BODY_BYTES) {
    throw new Error('Request payload exceeds 512 KB limit.');
  }
  if (!text.trim()) return {} as T;
  return JSON.parse(text) as T;
}
