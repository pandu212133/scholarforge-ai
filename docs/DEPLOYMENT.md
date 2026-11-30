# Deployment Guide — ScholarForge AI

## 1. Deploy Cloudflare Worker Gateway
```bash
cd gateway
npm install
npm run check && npm test
npx wrangler login
npx wrangler deploy
```
Optional Owner Secret Mode (Mode B):
```bash
npx wrangler secret put NVIDIA_API_KEY
npx wrangler secret put GATEWAY_ACCESS_TOKEN
```
Set `ALLOWED_ORIGINS` in `gateway/wrangler.jsonc` to your GitHub Pages origin (e.g. `https://<username>.github.io`).

Verify health:
```bash
curl -fsS https://scholarforge-gateway.<account>.workers.dev/health
```

## 2. Deploy Frontend to GitHub Pages
1. Create a GitHub repository (e.g. `scholarforge-ai`) and push `main`.
2. In **Settings → Pages**, set **Source** to **GitHub Actions**.
3. Workflow `.github/workflows/deploy-pages.yml` automatically sets `VITE_BASE_PATH=/<repo-name>/` and publishes `frontend/dist`.

## 3. Configure & Install PWA
1. Open your GitHub Pages URL (or Cloudflare Pages URL).
2. Go to **Settings**, paste your full HTTPS Cloudflare Worker Gateway URL, enter your `nvapi-...` key + passphrase, and tap **Encrypt & Save Vault**.
3. Tap **Test /health** → **Test Inference** → **Discover Models**.
4. On iPhone/iPad Safari: tap **Share → Add to Home Screen**.
