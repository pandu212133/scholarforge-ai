import {
  Env,
  checkRateLimit,
  corsHeaders,
  extractReadableHtmlText,
  isAllowedOrigin,
  jsonResponse,
  readBoundedJsonBody,
  safeFetchExternal,
} from './security/guard.js';
import {
  diagnoseNvidiaError,
  fetchNvidiaWithBackoff,
  resolveNvidiaApiKey,
} from './providers/nvidia.js';
import { OFFICIAL_SOURCE_REGISTRY } from './search/indiaOfficial.js';
import {
  BUILTIN_PUBLIC_PROVIDERS,
  OPTIONAL_KEYED_PROVIDERS,
  runExternalSearch,
} from './search/providers.js';

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    const origin = req.headers.get('Origin');

    if (req.method === 'OPTIONS') {
      if (!isAllowedOrigin(origin, env)) {
        return new Response('Origin rejected', { status: 403 });
      }
      return new Response(null, { status: 204, headers: corsHeaders(origin, env) });
    }

    if (!isAllowedOrigin(origin, env)) {
      return jsonResponse({ error: 'CORS origin not allowed.' }, 403, origin, env);
    }

    const clientIp = req.headers.get('CF-Connecting-IP') || 'local';
    if (!checkRateLimit(clientIp, 90, 60_000)) {
      return jsonResponse({ error: 'Gateway rate limit exceeded. Wait 60s.' }, 429, origin, env);
    }

    try {
      if (req.method === 'GET' && url.pathname === '/') {
        const accept = req.headers.get('Accept') || '';
        if (accept.includes('text/html')) {
          return new Response(
            `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>ScholarForge AI Gateway</title><body style="font-family:-apple-system,system-ui,sans-serif;max-width:620px;margin:48px auto;padding:0 20px;background:#0b1120;color:#f8fafc;line-height:1.6"><h1 style="margin:0 0 8px">ScholarForge AI Gateway</h1><p style="color:#94a3b8;margin:0 0 20px">Cloudflare Worker gateway is <strong>online</strong> (<code>v1.0.0</code>). Use this URL in ScholarForge Settings as your Gateway Base URL.</p><p><a href="https://pandu212133.github.io/scholarforge-ai/" style="display:inline-block;background:#0284c7;color:#fff;padding:12px 18px;border-radius:10px;text-decoration:none;font-weight:700">Open ScholarForge AI App →</a></p><p style="margin-top:20px;font-size:13px;color:#94a3b8">Health endpoint: <a href="/health" style="color:#38bdf8">/health</a> · Providers: <a href="/api/providers" style="color:#38bdf8">/api/providers</a></p></body></html>`,
            { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } },
          );
        }
        return jsonResponse(
          {
            ok: true,
            service: 'scholarforge-gateway',
            appUrl: 'https://pandu212133.github.io/scholarforge-ai/',
            endpoints: ['/health', '/api/providers', '/api/models', '/api/test', '/api/chat', '/api/embeddings', '/api/search', '/api/fetch', '/api/research'],
          },
          200,
          origin,
          env,
        );
      }

      if (req.method === 'GET' && url.pathname === '/health') {
        return jsonResponse(
          {
            ok: true,
            service: 'scholarforge-gateway',
            version: '1.0.0',
            hasOwnerSecret: Boolean(env.NVIDIA_API_KEY),
            note: 'Free public research APIs enabled; optional search keys supported via request headers.',
          },
          200,
          origin,
          env,
        );
      }

      if (req.method === 'GET' && url.pathname === '/api/providers') {
        return jsonResponse(
          {
            inference: ['nvidia-nim'],
            publicSearch: BUILTIN_PUBLIC_PROVIDERS,
            optionalSearch: OPTIONAL_KEYED_PROVIDERS,
            officialRegistryCount: OFFICIAL_SOURCE_REGISTRY.length,
            officialRegistry: OFFICIAL_SOURCE_REGISTRY,
          },
          200,
          origin,
          env,
        );
      }

      if ((req.method === 'POST' || req.method === 'GET') && url.pathname === '/api/models') {
        const { apiKey } = resolveNvidiaApiKey(req, env);
        const res = await fetchNvidiaWithBackoff('/models', apiKey, { method: 'GET' }, 1, 15_000);
        if (!res.ok) {
          const msg = diagnoseNvidiaError(res.status, await res.text());
          return jsonResponse({ error: msg }, res.status, origin, env);
        }
        const data = (await res.json()) as { data?: Array<{ id: string; owned_by?: string }> };
        return jsonResponse({ data: data.data || [] }, 200, origin, env);
      }

      if (req.method === 'POST' && url.pathname === '/api/test') {
        const { apiKey, mode } = resolveNvidiaApiKey(req, env);
        const body = await readBoundedJsonBody<{ model?: string }>(req);
        const model = body.model || 'nvidia/nemotron-3.5-lightning-30b-a3b';
        const res = await fetchNvidiaWithBackoff(
          '/chat/completions',
          apiKey,
          {
            method: 'POST',
            body: JSON.stringify({
              model,
              messages: [{ role: 'user', content: 'Reply with OK' }],
              max_tokens: 16,
              temperature: 0,
            }),
          },
          1,
          20_000,
        );
        if (!res.ok) {
          return jsonResponse({ ok: false, error: diagnoseNvidiaError(res.status, await res.text()) }, res.status, origin, env);
        }
        const data = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
        return jsonResponse(
          { ok: true, mode, model, reply: data.choices?.[0]?.message?.content || 'OK' },
          200,
          origin,
          env,
        );
      }

      if (req.method === 'POST' && url.pathname === '/api/chat') {
        const { apiKey } = resolveNvidiaApiKey(req, env);
        const body = await readBoundedJsonBody<Record<string, unknown>>(req);
        if (!body.model || !Array.isArray(body.messages)) {
          return jsonResponse({ error: 'model and messages array are required.' }, 400, origin, env);
        }
        const res = await fetchNvidiaWithBackoff(
          '/chat/completions',
          apiKey,
          { method: 'POST', body: JSON.stringify(body) },
          2,
          50_000,
        );
        if (!res.ok) {
          return jsonResponse({ error: diagnoseNvidiaError(res.status, await res.text()) }, res.status, origin, env);
        }
        if (body.stream && res.body) {
          return new Response(res.body, {
            status: 200,
            headers: {
              'Content-Type': 'text/event-stream; charset=utf-8',
              'Cache-Control': 'no-cache',
              ...corsHeaders(origin, env),
            },
          });
        }
        const data = await res.json();
        return jsonResponse(data, 200, origin, env);
      }

      if (req.method === 'POST' && url.pathname === '/api/embeddings') {
        const { apiKey } = resolveNvidiaApiKey(req, env);
        const body = await readBoundedJsonBody<Record<string, unknown>>(req);
        if (!body.model || !body.input) {
          return jsonResponse({ error: 'model and input are required.' }, 400, origin, env);
        }
        const res = await fetchNvidiaWithBackoff(
          '/embeddings',
          apiKey,
          { method: 'POST', body: JSON.stringify(body) },
          1,
          25_000,
        );
        if (!res.ok) {
          return jsonResponse({ error: diagnoseNvidiaError(res.status, await res.text()) }, res.status, origin, env);
        }
        return jsonResponse(await res.json(), 200, origin, env);
      }

      if (req.method === 'POST' && url.pathname === '/api/search') {
        const body = await readBoundedJsonBody<{ query?: string; provider?: string; limit?: number }>(req);
        const query = String(body.query || '').trim();
        if (!query) {
          return jsonResponse({ error: 'Search query is required.' }, 400, origin, env);
        }
        const out = await runExternalSearch(query, {
          provider: body.provider || req.headers.get('X-Search-Provider') || 'public_multi',
          limit: body.limit || 5,
          apiKey: req.headers.get('X-Search-Key') || undefined,
          cx: req.headers.get('X-Search-Cx') || undefined,
          searxngUrl: req.headers.get('X-Searxng-Url') || undefined,
        });
        return jsonResponse(
          {
            ...out,
            warning:
              out.mode === 'public_only'
                ? 'Using free public-source retrieval (Wikipedia, OpenAlex, Official India portals). Configure optional search API for broader web discovery.'
                : undefined,
          },
          200,
          origin,
          env,
        );
      }

      if (req.method === 'POST' && url.pathname === '/api/fetch') {
        const body = await readBoundedJsonBody<{ url?: string }>(req);
        if (!body.url) {
          return jsonResponse({ error: 'Target HTTPS url is required.' }, 400, origin, env);
        }
        const res = await safeFetchExternal(body.url);
        const ctype = (res.headers.get('content-type') || '').toLowerCase();
        if (!ctype.includes('text/') && !ctype.includes('json') && !ctype.includes('xml')) {
          return jsonResponse({ ok: false, error: `Unsupported content type: ${ctype}` }, 415, origin, env);
        }
        const raw = await res.text();
        const extracted = extractReadableHtmlText(raw);
        return jsonResponse(
          {
            ok: res.ok,
            status: res.status,
            url: res.url || body.url,
            title: extracted.title,
            text: extracted.text,
            fetchedAt: new Date().toISOString(),
          },
          200,
          origin,
          env,
        );
      }

      if (req.method === 'POST' && url.pathname === '/api/research') {
        const body = await readBoundedJsonBody<{ query?: string; provider?: string; limit?: number; fetchTop?: number }>(req);
        const query = String(body.query || '').trim();
        if (!query) {
          return jsonResponse({ error: 'Research query is required.' }, 400, origin, env);
        }
        const searchOut = await runExternalSearch(query, {
          provider: body.provider || 'public_multi',
          limit: body.limit || 5,
          apiKey: req.headers.get('X-Search-Key') || undefined,
          cx: req.headers.get('X-Search-Cx') || undefined,
          searxngUrl: req.headers.get('X-Searxng-Url') || undefined,
        });
        const topCount = Math.min(body.fetchTop ?? 2, 3);
        const enriched = await Promise.all(
          searchOut.results.slice(0, topCount).map(async (item) => {
            try {
              const r = await safeFetchExternal(item.url);
              if (!r.ok) return { ...item, excerpt: item.snippet };
              const html = await r.text();
              const ext = extractReadableHtmlText(html);
              return { ...item, excerpt: ext.text.slice(0, 2500) || item.snippet, fetchedAt: new Date().toISOString() };
            } catch {
              return { ...item, excerpt: item.snippet };
            }
          }),
        );
        return jsonResponse(
          {
            query,
            mode: searchOut.mode,
            providersQueried: searchOut.providersQueried,
            sources: [...enriched, ...searchOut.results.slice(topCount)],
          },
          200,
          origin,
          env,
        );
      }

      return jsonResponse({ error: `Route not found: ${url.pathname}` }, 404, origin, env);
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Unexpected gateway error';
      const status = /missing nvidia/i.test(msg) ? 401 : /ssrf|blocked|https|invalid/i.test(msg) ? 400 : 500;
      return jsonResponse({ error: msg }, status, origin, env);
    }
  },
};
