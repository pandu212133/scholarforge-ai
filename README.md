# ScholarForge AI

**Autonomous PDF Research & Knowledge Intelligence Platform** — zero mandatory monthly cost, local-first IndexedDB storage, Cloudflare Workers NVIDIA inference gateway, and GitHub Pages PWA deployment.

## Key Capabilities
- **PDF Document Intelligence**: Text-based + scanned (local Tesseract.js OCR fallback) PDFs, multi-column reading-order reconstruction, page-level quality reporting (Extracted / OCR / Partial / Failed), TOC & bibliography extraction.
- **Hierarchical Topic Discovery**: `Document → Chapter → Section → Topic → Subtopic` tree + independent Second AI Pass for missed concepts.
- **12-Agent Research Orchestrator (L1–L5)**: Persistent IndexedDB queue (Pause / Resume / Cancel / Budget Caps) integrating free public retrieval (Wikipedia, OpenAlex, Crossref, arXiv, Europe PMC, India Official Govt Sources) plus optional keyed search adapters (Brave, Tavily, SearXNG).
- **Claim-Level Fact Verification**: Separates PDF excerpts, retrieved external URLs, AI synthesis, and user notes. Zero fabricated URLs or citations.
- **Knowledge Graph & RAG**: Cytoscape.js interactive graph + Mermaid concept maps + local BM25 multi-document RAG chat with clickable `[Page N]` citations.
- **UPSC & APPSC Academy + FSRS**: UPSC Statement Traps table, AI-generated practice MCQs/Mains questions (strictly separated from verified PYQs), FSRS spaced repetition flashcards, and Mistake Journal.
- **9 Export Formats & Encrypted Backups**: PDF, DOCX, Markdown, HTML, JSON, Claims CSV, Anki CSV, Bibliography, Printable Notes, plus full JSON backup/restore.

## Quickstart
```bash
# 1. Cloudflare Worker Gateway
cd gateway
npm install
npm run check && npm test
npx wrangler login
npx wrangler deploy

# 2. Frontend PWA
cd ../frontend
npm install
npm run check && npm test
npm run build
```

See [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) and [docs/USER_MANUAL.md](docs/USER_MANUAL.md) for complete setup, Safari PWA installation, and troubleshooting.
