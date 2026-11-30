# Troubleshooting & Known Limitations

## Common Configuration Issues
- **CORS Error**: Ensure `ALLOWED_ORIGINS` in `gateway/wrangler.jsonc` includes your exact `https://<user>.github.io` origin (without trailing slash) and redeploy Worker.
- **Invalid Gateway URL**: Must start with `https://` (no trailing `/api`, no query parameters).
- **GitHub Pages 404 Assets**: Verify `.github/workflows/deploy-pages.yml` builds with `VITE_BASE_PATH=/<repo-name>/`.
- **HTTP 429 / Quota Exhausted**: Pause the Research Queue; all completed dossiers and checkpoints remain persisted in IndexedDB.

## Known Limitations
1. **Free Public Search Scope**: Without optional Brave/Tavily/SearXNG credentials, online discovery relies on public APIs (Wikipedia, OpenAlex, Crossref, arXiv, Europe PMC, India govt portals).
2. **iOS Safari Background Suspension**: iOS suspends PWA background execution when the app is closed; long queues must be kept open or resumed on next launch via IndexedDB checkpoints.
3. **Browser Storage Eviction**: Export periodic JSON backups in **Settings** to protect against iOS Safari cache eviction.
4. **Live NVIDIA Inference**: Requires user-supplied `nvapi-...` credentials; live inference is bounded by NVIDIA free-tier rate limits.
