import type { AppSettings } from '../types/domain';

export interface SearchResult {
  title: string;
  url: string;
  snippet: string;
  provider: string;
  publisher?: string;
  publishedAt?: string;
  authority: 'official' | 'academic' | 'encyclopedic' | 'web';
}

export function normalizeGatewayBase(rawUrl: string): string {
  const trimmed = String(rawUrl || '').trim().replace(/\/+$/, '');
  if (!trimmed) throw new Error('Configure your Cloudflare Worker Gateway URL in Settings.');
  const u = new URL(trimmed);
  const isLocal = u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1');
  if (u.protocol !== 'https:' && !isLocal) {
    throw new Error('Gateway URL must use HTTPS (except localhost development).');
  }
  if (u.username || u.password || u.search || u.hash) {
    throw new Error('Gateway URL must not contain credentials, query strings, or fragments.');
  }
  return u.toString().replace(/\/+$/, '');
}

function buildAuthHeaders(
  settings: AppSettings,
  creds: { nvidiaKey?: string; gatewayToken?: string; searchKey?: string },
): Record<string, string> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (settings.authMode === 'byok' && creds.nvidiaKey) {
    headers.Authorization = `Bearer ${creds.nvidiaKey}`;
  } else if (creds.gatewayToken) {
    headers['X-Gateway-Token'] = creds.gatewayToken;
  }
  if (settings.searchProvider) headers['X-Search-Provider'] = settings.searchProvider;
  if (creds.searchKey) headers['X-Search-Key'] = creds.searchKey;
  if (settings.searxngUrl) headers['X-Searxng-Url'] = settings.searxngUrl;
  return headers;
}

export async function checkGatewayHealth(gatewayUrl: string): Promise<{ ok: boolean; service: string; hasOwnerSecret?: boolean }> {
  const base = normalizeGatewayBase(gatewayUrl);
  const res = await fetch(`${base}/health`, { cache: 'no-store' });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || `Gateway HTTP ${res.status}`);
  return data;
}

export async function discoverNvidiaModels(
  settings: AppSettings,
  creds: { nvidiaKey?: string; gatewayToken?: string },
): Promise<Array<{ id: string; owned_by?: string }>> {
  const base = normalizeGatewayBase(settings.gatewayUrl);
  const res = await fetch(`${base}/api/models`, {
    method: 'POST',
    headers: buildAuthHeaders(settings, creds),
    body: '{}',
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || `Model discovery HTTP ${res.status}`);
  return data.data || [];
}

export async function testNvidiaConnection(
  settings: AppSettings,
  creds: { nvidiaKey?: string; gatewayToken?: string },
  model?: string,
): Promise<{ ok: boolean; model: string; reply: string }> {
  const base = normalizeGatewayBase(settings.gatewayUrl);
  const res = await fetch(`${base}/api/test`, {
    method: 'POST',
    headers: buildAuthHeaders(settings, creds),
    body: JSON.stringify({ model: model || settings.fastModel }),
  });
  const data = await res.json();
  if (!res.ok || !data.ok) throw new Error(data.error || `Connection test HTTP ${res.status}`);
  return data;
}

export async function callNvidiaChat(
  settings: AppSettings,
  creds: { nvidiaKey?: string; gatewayToken?: string },
  params: {
    model?: string;
    messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>;
    temperature?: number;
    max_tokens?: number;
    fallbackModels?: string[];
  },
): Promise<{ content: string; modelUsed: string; estimatedTokens: number }> {
  if (settings.localOnlyMode) {
    throw new Error('Local-only reading mode is active. Disable Local-only mode in Settings to run AI inference.');
  }
  const base = normalizeGatewayBase(settings.gatewayUrl);
  const candidates = [...new Set([params.model || settings.reasoningModel, ...(params.fallbackModels || []), settings.fastModel].filter(Boolean))];
  let lastError = 'Inference failed';

  for (const model of candidates) {
    const res = await fetch(`${base}/api/chat`, {
      method: 'POST',
      headers: buildAuthHeaders(settings, creds),
      body: JSON.stringify({
        model,
        messages: params.messages,
        temperature: params.temperature ?? 0.2,
        max_tokens: params.max_tokens ?? 2400,
      }),
    });
    const data = await res.json();
    if (res.ok) {
      const msg = data.choices?.[0]?.message;
      const content = String(msg?.content || msg?.reasoning_content || '').trim();
      const tokens = Number(data.usage?.total_tokens || Math.ceil(content.length / 4));
      return { content, modelUsed: model, estimatedTokens: tokens };
    }
    lastError = data.error || `HTTP ${res.status}`;
    if (res.status === 401 || res.status === 403 || res.status === 429) break;
  }
  throw new Error(lastError);
}

export async function runOnlineSearch(
  settings: AppSettings,
  creds: { searchKey?: string },
  query: string,
  limit = 5,
): Promise<{ results: SearchResult[]; providersQueried: string[]; mode: string; warning?: string }> {
  if (settings.localOnlyMode) {
    return { results: [], providersQueried: [], mode: 'local_only', warning: 'Local-only mode is active.' };
  }
  const base = normalizeGatewayBase(settings.gatewayUrl);
  const res = await fetch(`${base}/api/search`, {
    method: 'POST',
    headers: buildAuthHeaders(settings, creds),
    body: JSON.stringify({ query, provider: settings.searchProvider, limit }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || `Search HTTP ${res.status}`);
  return data;
}

export async function fetchOnlineContent(
  settings: AppSettings,
  targetUrl: string,
): Promise<{ ok: boolean; title: string; text: string; url: string; fetchedAt: string }> {
  const base = normalizeGatewayBase(settings.gatewayUrl);
  const res = await fetch(`${base}/api/fetch`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url: targetUrl }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || `Fetch HTTP ${res.status}`);
  return data;
}
