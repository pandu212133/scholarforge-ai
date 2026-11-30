import React, { useState } from 'react';
import type { AppSettings } from '../types/domain';
import { clearVault, hasSavedVault, maskSecret, saveVaultCredentials, unlockVaultCredentials } from '../security/vault';
import { checkGatewayHealth, discoverNvidiaModels, testNvidiaConnection } from '../services/gatewayClient';
import { exportDatabaseBackup, restoreDatabaseBackup } from '../storage/db';
import { triggerFileDownload } from '../engines/exportEngine';

interface Props {
  settings: AppSettings;
  onUpdateSettings: (patch: Partial<AppSettings>) => Promise<void>;
  activeCreds: { nvidiaKey: string; searchKey: string; gatewayToken: string };
  onSetCreds: (creds: { nvidiaKey: string; searchKey: string; gatewayToken: string }) => void;
  onDataRestored: () => Promise<void>;
}

export const SettingsView: React.FC<Props> = ({
  settings,
  onUpdateSettings,
  activeCreds,
  onSetCreds,
  onDataRestored,
}) => {
  const [nvidiaInput, setNvidiaInput] = useState(activeCreds.nvidiaKey);
  const [searchKeyInput, setSearchKeyInput] = useState(activeCreds.searchKey);
  const [gwTokenInput, setGwTokenInput] = useState(activeCreds.gatewayToken);
  const [passphrase, setPassphrase] = useState('');
  const [showSecrets, setShowSecrets] = useState(false);
  const [status, setStatus] = useState('');
  const [models, setModels] = useState<string[]>([]);
  const [vaultExists, setVaultExists] = useState(hasSavedVault());

  const handleSaveVault = async () => {
    try {
      const nv = nvidiaInput.trim();
      if (settings.authMode === 'byok' && !nv) {
        throw new Error('Enter your NVIDIA API key (nvapi-...) first.');
      }
      const next = { nvidiaKey: nv, searchKey: searchKeyInput.trim(), gatewayToken: gwTokenInput.trim() };
      await saveVaultCredentials(next, passphrase);
      onSetCreds(next);
      setVaultExists(true);
      setStatus('Credentials encrypted locally with PBKDF2-SHA-256 + AES-GCM-256.');
    } catch (e) {
      setStatus(e instanceof Error ? e.message : 'Vault encryption failed.');
    }
  };

  const handleUnlock = async () => {
    try {
      const unlocked = await unlockVaultCredentials(passphrase);
      onSetCreds({ nvidiaKey: unlocked.nvidiaKey || '', searchKey: unlocked.searchKey || '', gatewayToken: unlocked.gatewayToken || '' });
      setNvidiaInput(unlocked.nvidiaKey || '');
      setSearchKeyInput(unlocked.searchKey || '');
      setGwTokenInput(unlocked.gatewayToken || '');
      setStatus(`Vault unlocked (${maskSecret(unlocked.nvidiaKey || '')}).`);
    } catch (e) {
      setStatus(e instanceof Error ? e.message : 'Wrong passphrase or corrupted vault.');
    }
  };

  return (
    <div className="space-y-4 max-w-3xl">
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
        <h2 className="text-lg font-bold">Cloudflare Gateway &amp; NVIDIA Vault</h2>
        <p className="text-xs text-slate-500">
          Zero mandatory cost: uses your Cloudflare Worker URL + NVIDIA NIM key (`nvapi-...`). Note: cloud inference is sent to NVIDIA only with your consent, and free tiers carry rate limits.
        </p>

        <div className="grid gap-3 md:grid-cols-2">
          <label className="text-xs font-semibold block">
            Cloudflare Worker Gateway URL (HTTPS)
            <input
              type="url"
              value={settings.gatewayUrl}
              onChange={(e) => onUpdateSettings({ gatewayUrl: e.target.value })}
              placeholder="https://scholarforge-gateway.<account>.workers.dev"
              className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm"
            />
          </label>
          <label className="text-xs font-semibold block">
            Credential Mode
            <select
              value={settings.authMode}
              onChange={(e) => onUpdateSettings({ authMode: e.target.value as AppSettings['authMode'] })}
              className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm"
            >
              <option value="byok">Mode A · Personal NVIDIA Key (Encrypted Vault)</option>
              <option value="owner_gateway">Mode B · Owner Private Worker Secret</option>
            </select>
          </label>
        </div>

        <div className="grid gap-3 md:grid-cols-2">
          <label className="text-xs font-semibold block">
            NVIDIA API Key (nvapi-...)
            <div className="relative mt-1">
              <input
                type={showSecrets ? 'text' : 'password'}
                value={nvidiaInput}
                onChange={(e) => {
                  setNvidiaInput(e.target.value);
                  onSetCreds({ ...activeCreds, nvidiaKey: e.target.value.trim() });
                }}
                placeholder="nvapi-..."
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 pl-3 pr-14 py-2 text-sm"
              />
              <button
                type="button"
                onClick={() => setShowSecrets((s) => !s)}
                className="absolute right-1.5 top-1.5 px-2 py-1 text-[11px] font-semibold rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              >
                {showSecrets ? 'Hide' : 'Show'}
              </button>
            </div>
          </label>
          <label className="text-xs font-semibold block">
            Vault Passphrase (min 8 chars)
            <input
              type={showSecrets ? 'text' : 'password'}
              value={passphrase}
              onChange={(e) => setPassphrase(e.target.value)}
              placeholder="Enter passphrase (8+ chars)"
              className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm"
            />
          </label>
        </div>

        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={handleSaveVault} className="px-3 py-2 rounded-lg bg-sky-700 text-white text-xs font-semibold">
            Encrypt &amp; Save Vault
          </button>
          {vaultExists && (
            <button type="button" onClick={handleUnlock} className="px-3 py-2 rounded-lg bg-emerald-700 text-white text-xs font-semibold">
              Unlock Vault
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              clearVault();
              setVaultExists(false);
              onSetCreds({ nvidiaKey: '', searchKey: '', gatewayToken: '' });
              setStatus('Vault cleared.');
            }}
            className="px-3 py-2 rounded-lg border border-rose-400 text-rose-600 text-xs font-semibold"
          >
            Forget Key
          </button>
          <button
            type="button"
            onClick={async () => {
              try {
                const h = await checkGatewayHealth(settings.gatewayUrl);
                setStatus(`Gateway OK (${h.service})`);
              } catch (e) {
                setStatus(e instanceof Error ? e.message : 'Health failed');
              }
            }}
            className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold"
          >
            Test /health
          </button>
          <button
            type="button"
            onClick={async () => {
              try {
                const r = await testNvidiaConnection(settings, activeCreds);
                setStatus(`NVIDIA OK (${r.model}): ${r.reply}`);
              } catch (e) {
                setStatus(e instanceof Error ? e.message : 'Test failed');
              }
            }}
            className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold"
          >
            Test Inference
          </button>
          <button
            type="button"
            onClick={async () => {
              try {
                const list = await discoverNvidiaModels(settings, activeCreds);
                setModels(list.map((m) => m.id));
                setStatus(`Discovered ${list.length} active NVIDIA models.`);
              } catch (e) {
                setStatus(e instanceof Error ? e.message : 'Discovery failed');
              }
            }}
            className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold"
          >
            Discover Models
          </button>
        </div>
        {status && <p className="text-xs font-semibold text-sky-700 dark:text-sky-400">{status}</p>}
      </div>

      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
        <h3 className="text-sm font-bold">Model Routing, Search Provider &amp; Resource Budgets</h3>
        <div className="grid gap-3 md:grid-cols-2">
          <label className="text-xs font-semibold block">
            Fast Model
            <input
              value={settings.fastModel}
              onChange={(e) => onUpdateSettings({ fastModel: e.target.value })}
              className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-1.5 text-xs"
            />
          </label>
          <label className="text-xs font-semibold block">
            Reasoning / Synthesis Model
            <input
              value={settings.reasoningModel}
              onChange={(e) => onUpdateSettings({ reasoningModel: e.target.value })}
              className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-1.5 text-xs"
            />
          </label>
          <label className="text-xs font-semibold block">
            Search Provider
            <select
              value={settings.searchProvider}
              onChange={(e) => onUpdateSettings({ searchProvider: e.target.value })}
              className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-1.5 text-xs"
            >
              <option value="public_multi">Free Public Multi-Source (Wikipedia + OpenAlex + India Govt)</option>
              <option value="india_official">India Official Sources Only</option>
              <option value="arxiv">arXiv Preprints</option>
              <option value="europepmc">Europe PMC</option>
              <option value="brave">Optional: Brave Search (Keyed)</option>
              <option value="tavily">Optional: Tavily (Keyed)</option>
              <option value="searxng">Optional: Self-hosted SearXNG</option>
            </select>
          </label>
          <label className="text-xs font-semibold block">
            Max AI Calls / Document
            <input
              type="number"
              min={1}
              max={200}
              value={settings.maxAiCallsPerDoc}
              onChange={(e) => onUpdateSettings({ maxAiCallsPerDoc: Number(e.target.value) || 40 })}
              className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-1.5 text-xs"
            />
          </label>
        </div>

        {models.length > 0 && (
          <label className="text-xs font-semibold block">
            Assign Discovered Model to Reasoning
            <select
              onChange={(e) => e.target.value && onUpdateSettings({ reasoningModel: e.target.value })}
              className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-1.5 text-xs"
            >
              <option value="">Choose model ({models.length})</option>
              {models.map((m) => (
                <option key={m} value={m}>{m}</option>
              ))}
            </select>
          </label>
        )}

        <label className="flex items-center gap-2 text-xs font-semibold">
          <input
            type="checkbox"
            checked={settings.localOnlyMode}
            onChange={(e) => onUpdateSettings({ localOnlyMode: e.target.checked })}
          />
          Local-Only Reading Mode (disables all external AI &amp; web calls)
        </label>
      </div>

      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-2">
        <h3 className="text-sm font-bold">IndexedDB Backup &amp; Restore</h3>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={async () => {
              const json = await exportDatabaseBackup(false);
              triggerFileDownload(json, `scholarforge-backup-${new Date().toISOString().slice(0, 10)}.json`, 'application/json');
              setStatus('Backup exported.');
            }}
            className="px-3 py-2 rounded-lg bg-slate-800 text-white text-xs font-semibold"
          >
            Export Full Backup (JSON)
          </button>
          <label className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold cursor-pointer">
            Restore Backup
            <input
              type="file"
              accept="application/json"
              className="hidden"
              onChange={async (e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                try {
                  const res = await restoreDatabaseBackup(await file.text());
                  await onDataRestored();
                  setStatus(`Restored ${res.documentsRestored} document(s).`);
                } catch (err) {
                  setStatus(err instanceof Error ? err.message : 'Restore failed');
                }
              }}
            />
          </label>
        </div>
      </div>
    </div>
  );
};
