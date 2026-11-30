# Test Report — ScholarForge AI (v1.0.0)

## Summary
- **Gateway (`gateway/tests/gateway.test.ts`)**: `8/8` tests passed (`tsc --noEmit` + `vitest run`).
- **Frontend (`frontend/tests/core.test.ts`)**: `7/7` tests passed (`tsc --noEmit` + `vitest run` + `vite build`).
- **Production PWA Build**: Verified (`dist/sw.js`, `64` precached assets via Workbox).

## Verified Scenarios
1. **SSRF & Origin Security**: Blocked `http://`, `127.0.0.1`, `10.0.0.5`, `192.168.1.1`, `169.254.169.254`, embedded credentials; verified CORS origin checks and Mode A/B auth resolution.
2. **HTML & Prompt-Injection Isolation**: Verified DOMPurify script stripping and `<UNTRUSTED_DATA>` directive filtering.
3. **Resilient JSON Recovery**: Verified recovery from truncated/missing-comma LLM JSON outputs.
4. **PDF Reading Order & Language**: Verified 2-column reading-order reconstruction and English/Telugu script detection.
5. **BM25 RAG & Topic Discovery**: Verified multi-page BM25 ranking with exact page citations and UPSC/APPSC tagging.
6. **FSRS & Mistake Analytics**: Verified stability/difficulty/lapse transitions and weakness counting.
7. **Multi-Format Exports**: Verified Markdown, Claims CSV, Anki CSV, DOCX, and A4 PDF (`%PDF`) binary generation.

## Explicitly Marked Unverified in Environment
- Live NVIDIA NIM inference and live Playwright browser E2E device matrix require user-supplied `nvapi-...` credentials and physical iPhone 16 Pro Max / iPad Pro M4 hardware; public search retrieval was tested with mocked fetch in unit tests and against live Worker health checks.
