# Changelog

## v1.0.0 (2026-12-01)
- Initial production release of **ScholarForge AI**.
- **Cloudflare Worker Gateway (`gateway/`)**: `/health`, `/api/providers`, `/api/models`, `/api/chat`, `/api/embeddings`, `/api/search`, `/api/fetch`, `/api/research`, `/api/test` with strict CORS, SSRF guard, rate limiting, exponential backoff, Mode A/B auth, and zero-key public search adapters (Wikipedia, OpenAlex, Crossref, arXiv, Europe PMC, India Official Sources).
- **Frontend PWA (`frontend/`)**: React + TypeScript + Vite + Tailwind CSS + Dexie.js IndexedDB + PDF.js + Tesseract.js OCR + BM25 RAG + 12-agent Orchestrator + Claim Verification DB + Cytoscape/Mermaid Knowledge Graph + UPSC/APPSC Academy + FSRS Spaced Repetition + 9 export formats + encrypted backup/restore.
