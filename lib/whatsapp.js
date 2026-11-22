// Verificación, deduplicación, extracción de mensajes y envío de respuestas para WhatsApp Cloud API.
import crypto from 'node:crypto';
import { safeEqual } from './security.js';

export const WHATSAPP_MAX_TEXT = 2000;

export function createDedupCache({ ttlMs = 24 * 60 * 60 * 1000, maxEntries = 2000 } = {}) {
  const cache = new Map();

  function prune(now = Date.now()) {
    for (const [k, exp] of cache) {
      if (exp <= now) cache.delete(k);
      else break;
    }
  }

  function mark(id) {
    if (!id || typeof id !== 'string') return false;
    const now = Date.now();
    prune(now);
    if (cache.has(id)) return true;
    if (cache.size >= maxEntries) {
      const oldest = cache.keys().next().value;
      if (oldest !== undefined) cache.delete(oldest);
    }
    cache.set(id, now + ttlMs);
    return false;
  }

  return {
    mark,
    delete: (id) => cache.delete(id),
    clear: () => cache.clear(),
    get size() { prune(); return cache.size; },
  };
}

export function verifyWebhookChallenge(searchParams, expectedToken) {
  if (!expectedToken) return { ok: false, status: 403, body: 'Token de verificación inválido' };
  const ok = searchParams.get('hub.mode') === 'subscribe' && safeEqual(searchParams.get('hub.verify_token') || '', expectedToken);
  return {
    ok,
    status: ok ? 200 : 403,
    body: ok ? searchParams.get('hub.challenge') || '' : 'Token de verificación inválido',
  };
}

export function verifyWebhookSignature(rawBody, signatureHeader, secret) {
  if (!secret || typeof signatureHeader !== 'string' || !signatureHeader) return false;
  const expected = 'sha256=' + crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
  return safeEqual(signatureHeader, expected);
}

export function extractWhatsappMessages(payload, { allowedNumbers, phoneId, dedupCache, maxText = WHATSAPP_MAX_TEXT }) {
  if (payload?.object !== 'whatsapp_business_account') return [];
  const extracted = [];
  for (const entry of Array.isArray(payload.entry) ? payload.entry : []) {
    for (const change of Array.isArray(entry?.changes) ? entry.changes : []) {
      if (phoneId && change?.value?.metadata?.phone_number_id !== phoneId) continue;
      for (const msg of Array.isArray(change?.value?.messages) ? change.value.messages : []) {
        if (!allowedNumbers.includes(String(msg?.from || ''))) continue;
        const msgId = typeof msg?.id === 'string' ? msg.id : '';
        if (msgId && dedupCache?.mark(msgId)) continue;
        if (msg?.type !== 'text' || typeof msg?.text?.body !== 'string') continue;
        const text = msg.text.body.slice(0, maxText).trim();
        if (!text) continue;
        extracted.push({ from: String(msg.from), id: msgId, isQuery: text.startsWith('?'), text, reply: null });
      }
    }
  }
  return extracted;
}

export async function sendWhatsappReply(to, body, {
  token = process.env.WHATSAPP_TOKEN,
  phoneId = process.env.WHATSAPP_PHONE_ID,
  fetchImpl = fetch,
} = {}) {
  if (!token || !phoneId) return;
  try {
    const response = await fetchImpl(`https://graph.facebook.com/v21.0/${phoneId}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ messaging_product: 'whatsapp', to, type: 'text', text: { body: String(body ?? '').slice(0, 4000) } }),
      signal: AbortSignal.timeout(10000),
    });
    await response.body?.cancel().catch(() => {});
  } catch (e) {
    console.warn('[whatsapp] no se pudo responder:', e.message);
  }
}
