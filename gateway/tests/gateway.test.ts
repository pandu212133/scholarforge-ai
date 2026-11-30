import { describe, expect, it, vi } from 'vitest';
import worker from '../src/index.js';
import {
  extractReadableHtmlText,
  isAllowedOrigin,
  validateSafeExternalUrl,
} from '../src/security/guard.js';
import { diagnoseNvidiaError, resolveNvidiaApiKey } from '../src/providers/nvidia.js';

describe('ScholarForge Gateway Security & Routes', () => {
  it('blocks private IP and HTTP URLs (SSRF guard)', () => {
    expect(() => validateSafeExternalUrl('http://example.com')).toThrow(/HTTPS/i);
    expect(() => validateSafeExternalUrl('https://127.0.0.1/secret')).toThrow(/SSRF/i);
    expect(() => validateSafeExternalUrl('https://10.0.0.5/admin')).toThrow(/SSRF/i);
    expect(() => validateSafeExternalUrl('https://169.254.169.254/latest/meta-data')).toThrow(/SSRF/i);
    expect(() => validateSafeExternalUrl('https://user:pass@example.com')).toThrow(/credentials/i);
    expect(validateSafeExternalUrl('https://pib.gov.in/PressReleasePage.aspx').hostname).toBe('pib.gov.in');
  });

  it('validates CORS origins accurately', () => {
    expect(isAllowedOrigin('https://user.github.io', {})).toBe(true);
    expect(isAllowedOrigin('http://localhost:5173', {})).toBe(true);
    expect(isAllowedOrigin('https://evil.example.com', { ALLOWED_ORIGINS: 'https://user.github.io' })).toBe(false);
    expect(isAllowedOrigin('https://user.github.io', { ALLOWED_ORIGINS: 'https://user.github.io' })).toBe(true);
  });

  it('sanitizes HTML and removes scripts/navs safely', () => {
    const out = extractReadableHtmlText(
      '<html><head><title>RBI Report</title></head><body><script>alert(1)</script><nav>Menu</nav><p>Inflation fell &amp; GDP grew.</p></body></html>',
    );
    expect(out.title).toBe('RBI Report');
    expect(out.text).toContain('Inflation fell & GDP grew.');
    expect(out.text).not.toContain('alert(1)');
    expect(out.text).not.toContain('Menu');
  });

  it('serves GET /health and GET /api/providers', async () => {
    const hRes = await worker.fetch(new Request('https://gw.test/health'), {});
    expect(hRes.status).toBe(200);
    const hJson = (await hRes.json()) as { ok: boolean; service: string };
    expect(hJson.ok).toBe(true);
    expect(hJson.service).toBe('scholarforge-gateway');

    const pRes = await worker.fetch(new Request('https://gw.test/api/providers'), {});
    expect(pRes.status).toBe(200);
    const pJson = (await pRes.json()) as { publicSearch: Array<{ id: string }>; officialRegistryCount: number };
    expect(pJson.publicSearch.some((p) => p.id === 'wikipedia')).toBe(true);
    expect(pJson.officialRegistryCount).toBeGreaterThanOrEqual(25);
  });

  it('supports Mode A BYOK and Mode B owner secret and rejects missing key', () => {
    expect(() => resolveNvidiaApiKey(new Request('https://gw.test/api/chat'), {})).toThrow(/Missing NVIDIA/);
    const byok = resolveNvidiaApiKey(
      new Request('https://gw.test/api/chat', { headers: { Authorization: 'Bearer nvapi-test-123' } }),
      {},
    );
    expect(byok.mode).toBe('byok');
    expect(byok.apiKey).toBe('nvapi-test-123');

    const sec = resolveNvidiaApiKey(
      new Request('https://gw.test/api/chat', { headers: { 'X-Gateway-Token': 'secret-tok' } }),
      { NVIDIA_API_KEY: 'nvapi-owner', GATEWAY_ACCESS_TOKEN: 'secret-tok' },
    );
    expect(sec.mode).toBe('gateway_secret');
  });

  it('diagnoses NVIDIA HTTP 401/410/429 cleanly', () => {
    expect(diagnoseNvidiaError(401)).toContain('401');
    expect(diagnoseNvidiaError(410)).toContain('410');
    expect(diagnoseNvidiaError(429)).toContain('429');
  });

  it('rejects private URLs on POST /api/fetch', async () => {
    const res = await worker.fetch(
      new Request('https://gw.test/api/fetch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: 'http://192.168.1.1' }),
      }),
      {},
    );
    expect(res.status).toBe(400);
  });

  it('executes mocked public search via POST /api/search without fabricating citations', async () => {
    const origFetch = globalThis.fetch;
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const u = String(input);
      if (u.includes('wikipedia.org')) {
        return new Response(
          JSON.stringify({ query: { search: [{ title: 'Monetary Policy Committee', snippet: 'RBI rate panel' }] } }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ results: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }) as typeof fetch;

    try {
      const res = await worker.fetch(
        new Request('https://gw.test/api/search', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ query: 'Monetary Policy Committee', provider: 'wikipedia' }),
        }),
        {},
      );
      expect(res.status).toBe(200);
      const data = (await res.json()) as { mode: string; results: Array<{ url: string }> };
      expect(data.mode).toBe('public_only');
      expect(data.results[0].url).toContain('en.wikipedia.org/wiki/Monetary_Policy_Committee');
    } finally {
      globalThis.fetch = origFetch;
    }
  });
});
