# ADR-001: ScholarForge AI Architecture

## Status
Accepted (v1.0.0)

## Decisions
1. **Local-First Persistence (Dexie.js IndexedDB)**: Stores PDF binaries, extracted pages, hierarchical topics, claims, dossiers, flashcards, and research job checkpoints locally on-device with zero paid database cost.
2. **Cloudflare Worker Stateless Gateway**: Handles NVIDIA NIM inference (`integrate.api.nvidia.com/v1`), SSRF-guarded external retrieval, CORS validation, and bounded exponential backoff without long-running server locks.
3. **Two Credential Modes**:
   - **Mode A (BYOK)**: `nvapi-...` encrypted client-side via `PBKDF2-SHA-256` (120k iterations) + `AES-GCM-256`.
   - **Mode B (Owner Gateway)**: Cloudflare Worker secret (`NVIDIA_API_KEY`) protected by `X-Gateway-Token`.
4. **Public-First Retrieval**: Built-in adapters for Wikipedia, OpenAlex, Crossref, arXiv, Europe PMC, and India Official Govt Portals work without paid search keys; Brave/Tavily/SearXNG remain strictly optional.
5. **Untrusted Content Isolation**: PDF and fetched HTML content is wrapped inside `<UNTRUSTED_DATA>` boundaries and sanitized with DOMPurify before rendering.
