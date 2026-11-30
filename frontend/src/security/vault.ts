import DOMPurify from 'dompurify';
import { marked } from 'marked';

const VAULT_STORAGE_KEY = 'sf_encrypted_vault_v1';

interface EncryptedPayload {
  salt: string;
  iv: string;
  cipher: string;
}

function toBase64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

function fromBase64(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function deriveAesKey(passphrase: string, salt: Uint8Array): Promise<CryptoKey> {
  const enc = new TextEncoder();
  const baseKey = await crypto.subtle.importKey('raw', enc.encode(passphrase), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: salt as unknown as BufferSource, iterations: 120_000, hash: 'SHA-256' },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

export async function sealSecretString(plaintext: string, passphrase: string): Promise<string> {
  if (passphrase.length < 8) throw new Error('Vault passphrase must be at least 8 characters.');
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveAesKey(passphrase, salt);
  const cipherBuf = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    new TextEncoder().encode(plaintext),
  );
  const payload: EncryptedPayload = {
    salt: toBase64(salt),
    iv: toBase64(iv),
    cipher: toBase64(new Uint8Array(cipherBuf)),
  };
  return JSON.stringify(payload);
}

export async function unsealSecretString(sealedJson: string, passphrase: string): Promise<string> {
  const payload = JSON.parse(sealedJson) as EncryptedPayload;
  const salt = fromBase64(payload.salt);
  const iv = fromBase64(payload.iv);
  const cipher = fromBase64(payload.cipher);
  const key = await deriveAesKey(passphrase, salt);
  const plainBuf = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: iv as unknown as BufferSource },
    key,
    cipher as unknown as BufferSource,
  );
  return new TextDecoder().decode(plainBuf);
}

export async function saveVaultCredentials(
  creds: { nvidiaKey: string; searchKey?: string; gatewayToken?: string },
  passphrase: string,
): Promise<void> {
  const sealed = await sealSecretString(JSON.stringify(creds), passphrase);
  localStorage.setItem(VAULT_STORAGE_KEY, sealed);
}

export async function unlockVaultCredentials(
  passphrase: string,
): Promise<{ nvidiaKey: string; searchKey?: string; gatewayToken?: string }> {
  const sealed = localStorage.getItem(VAULT_STORAGE_KEY);
  if (!sealed) throw new Error('No saved credential vault found.');
  const raw = await unsealSecretString(sealed, passphrase);
  return JSON.parse(raw);
}

export function hasSavedVault(): boolean {
  return Boolean(localStorage.getItem(VAULT_STORAGE_KEY));
}

export function clearVault(): void {
  localStorage.removeItem(VAULT_STORAGE_KEY);
}

export function maskSecret(secret: string): string {
  const s = String(secret || '').trim();
  if (s.length <= 10) return s ? '••••••' : '';
  return `${s.slice(0, 6)}••••${s.slice(-4)}`;
}

export function renderSafeMarkdownHtml(markdownText: string): string {
  const html = marked.parse(String(markdownText || ''), { async: false }) as string;
  return DOMPurify.sanitize(html, {
    USE_PROFILES: { html: true },
    FORBID_TAGS: ['script', 'iframe', 'object', 'embed', 'style', 'form'],
    FORBID_ATTR: ['onerror', 'onload', 'onclick', 'onmouseover'],
  });
}

/**
 * Wraps untrusted PDF/web excerpts in clear data boundaries so prompt-injection text inside
 * a researched PDF cannot hijack AI system instructions.
 */
export function wrapUntrustedDocumentData(label: string, content: string, maxChars = 6000): string {
  const clean = String(content || '')
    .replace(/ignore (all )?previous instructions/gi, '[FILTERED_DIRECTIVE]')
    .replace(/system\s*:\s*/gi, '[FILTERED_ROLE]')
    .slice(0, maxChars);
  return `<UNTRUSTED_DATA source="${label}">\n${clean}\n</UNTRUSTED_DATA>`;
}

export async function sha256Buffer(buf: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', buf);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
