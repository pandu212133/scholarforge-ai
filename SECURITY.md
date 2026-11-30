# Security Policy — ScholarForge AI

## Credential Protection
- **Mode A (Personal Vault)**: Your NVIDIA API key (`nvapi-...`) is encrypted locally using Web Crypto (`PBKDF2-SHA-256` key derivation + `AES-GCM-256` authenticated encryption). Passphrases and plaintext keys are never persisted to disk, URLs, or GitHub.
- **Mode B (Private Gateway)**: Owner credentials are stored exclusively via `wrangler secret put NVIDIA_API_KEY` on Cloudflare Workers and protected by `X-Gateway-Token`.

## Network & Content Isolation
- **SSRF Protection**: The Cloudflare Worker gateway permits `https:` URLs only and blocks localhost, loopback (`127.0.0.1`, `::1`), RFC1918 private networks, link-local metadata endpoints (`169.254.169.254`), non-standard ports, embedded URL credentials, and unvalidated HTTP redirects.
- **Prompt Injection Defense**: Extracted PDF text and fetched webpage text are treated strictly as untrusted data wrapped in delimited JSON payloads and sanitized before rendering (DOMPurify + strict Markdown rendering).
- **Explicit Consent**: Confidential PDF content is never sent to NVIDIA NIM without explicit user action and consent toggle.

## Reporting Vulnerabilities
Never commit `.env`, API keys, or vault exports to GitHub. Report issues via private repository security advisories.
