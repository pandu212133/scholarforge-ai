# User Manual — ScholarForge AI

## 1. Getting Started
1. Open **Settings** and enter your Cloudflare Worker Gateway URL (HTTPS) and NVIDIA API key (`nvapi-...`), then set an 8+ character passphrase and tap **Encrypt & Save Vault**.
2. Tap **Test /health**, **Test Inference**, and **Discover Models** to confirm connectivity.

## 2. Importing PDFs
- Go to **Library** (or tap **Import PDF** on **Home**).
- Toggle **Local Tesseract OCR fallback** for scanned documents.
- After import, review the **PDF Extraction Quality Report** (`Extracted`, `OCR Recovered`, `Partial`, `Failed`).

## 3. Reading, Topic Discovery & Multi-Agent Research
- Open **Reader** for the split-pane view (Chapter/Topic Tree · Page Reader · Research Intelligence).
- Tap **+ AI Discover** (Pass 1) and **Pass 2 Missed Topics** (in **Research**) for full hierarchical coverage.
- Select **Research Level 1–5**, check the estimated AI/search call budget, and tap **Research Next 5 Topics**. Use **Pause** / **Cancel** anytime; progress is saved in IndexedDB.

## 4. AI Chat (BM25 RAG), Knowledge Graph, Academy & Exports
- **AI Chat**: Ask questions across one document or all documents; click `[Page N]` chips to jump straight to source pages.
- **Graph**: Explore Cytoscape knowledge nodes and Mermaid concept maps.
- **Academy & Cards**: Practice UPSC/APPSC questions, review Statement Traps, and study with FSRS spaced repetition.
- **Reports**: Export PDF, DOCX, Markdown, HTML, JSON, Claims CSV, Anki CSV, Bibliography, or Printable Notes.
