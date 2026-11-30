import { Env } from '../security/guard.js';

export const NVIDIA_BASE_URL = 'https://integrate.api.nvidia.com/v1';

export function resolveNvidiaApiKey(req: Request, env: Env): { apiKey: string; mode: 'byok' | 'gateway_secret' } {
  const auth = req.headers.get('Authorization') || '';
  if (auth.startsWith('Bearer ') && auth.slice(7).trim()) {
    return { apiKey: auth.slice(7).trim(), mode: 'byok' };
  }
  const gwToken = req.headers.get('X-Gateway-Token') || '';
  if (env.NVIDIA_API_KEY && env.GATEWAY_ACCESS_TOKEN && gwToken === env.GATEWAY_ACCESS_TOKEN) {
    return { apiKey: env.NVIDIA_API_KEY, mode: 'gateway_secret' };
  }
  if (env.NVIDIA_API_KEY && !env.GATEWAY_ACCESS_TOKEN) {
    return { apiKey: env.NVIDIA_API_KEY, mode: 'gateway_secret' };
  }
  throw new Error('Missing NVIDIA API key. Provide Bearer token (Mode A) or configure Worker secret (Mode B).');
}

export function diagnoseNvidiaError(status: number, bodyText = ''): string {
  const hint = bodyText.slice(0, 180);
  if (status === 401) return 'NVIDIA API key rejected (401). Check your nvapi-... key.';
  if (status === 403) return 'NVIDIA access forbidden (403). Verify key permissions or model entitlement.';
  if (status === 410) return 'Selected NVIDIA model is retired/unavailable (410). Discover and pick an active model.';
  if (status === 429) return 'NVIDIA free-tier rate limit / quota reached (429). Pause briefly and retry.';
  if (status >= 500) return `NVIDIA upstream error (${status}). Try again shortly.`;
  return `NVIDIA API error HTTP ${status}${hint ? `: ${hint}` : ''}`;
}

async function sleep(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

export async function fetchNvidiaWithBackoff(
  path: string,
  apiKey: string,
  init: RequestInit = {},
  retries = 2,
  timeoutMs = 28_000,
): Promise<Response> {
  const url = `${NVIDIA_BASE_URL}${path}`;
  let lastRes: Response | null = null;

  for (let attempt = 0; attempt <= retries; attempt++) {
    const res = await fetch(url, {
      ...init,
      signal: AbortSignal.timeout(timeoutMs),
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
        ...(init.headers || {}),
      },
    });
    lastRes = res;
    if (res.status !== 429 && res.status < 500) {
      return res;
    }
    if (attempt < retries) {
      const baseDelay = res.status === 429 ? 1200 : 600;
      const jitter = Math.floor(Math.random() * 400);
      await sleep(baseDelay * (attempt + 1) + jitter);
    }
  }
  return lastRes as Response;
}
