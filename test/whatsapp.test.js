import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import {
  WHATSAPP_MAX_TEXT,
  createDedupCache,
  extractWhatsappMessages,
  sendWhatsappReply,
  verifyWebhookChallenge,
  verifyWebhookSignature,
} from '../lib/whatsapp.js';

test('verifyWebhookChallenge y verifyWebhookSignature validan tokens y HMAC', () => {
  const ok = verifyWebhookChallenge(new URLSearchParams('hub.mode=subscribe&hub.verify_token=t1&hub.challenge=ch'), 't1');
  assert.deepEqual(ok, { ok: true, status: 200, body: 'ch' });
  const bad = verifyWebhookChallenge(new URLSearchParams('hub.mode=subscribe&hub.verify_token=no&hub.challenge=ch'), 't1');
  assert.equal(bad.ok, false);
  assert.equal(bad.status, 403);

  const raw = Buffer.from('{"hello":"world"}');
  const sig = 'sha256=' + crypto.createHmac('sha256', 'sec').update(raw).digest('hex');
  assert.equal(verifyWebhookSignature(raw, sig, 'sec'), true);
  assert.equal(verifyWebhookSignature(raw, sig, 'otro'), false);
  assert.equal(verifyWebhookSignature(raw, '', 'sec'), false);
});

test('createDedupCache y extractWhatsappMessages filtran, deduplican y truncan', () => {
  const cache = createDedupCache({ ttlMs: 60_000, maxEntries: 3 });
  assert.equal(cache.mark('a'), false);
  assert.equal(cache.mark('a'), true);
  cache.mark('b');
  cache.mark('c');
  cache.mark('d'); // evicta 'a'
  assert.equal(cache.size, 3);
  assert.equal(cache.mark('a'), false);

  const dedupCache = createDedupCache();
  const wrongObj = extractWhatsappMessages({ object: 'page', entry: [] }, { allowedNumbers: ['57300'], dedupCache });
  assert.deepEqual(wrongObj, []);

  const payload = {
    object: 'whatsapp_business_account',
    entry: [{
      changes: [
        {
          value: {
            metadata: { phone_number_id: 'otro' },
            messages: [{ id: 'm0', from: '57300', type: 'text', text: { body: 'hola 10 mil' } }],
          },
        },
        {
          value: {
            metadata: { phone_number_id: 'pid-1' },
            messages: [
              { id: 'm-empty', from: '57300', type: 'text', text: { body: '   ' } },
              { id: 'm-empty', from: '57300', type: 'text', text: { body: 'almuerzo 10 mil' } }, // mismo id ya deduplicado
              { id: 'm-q', from: '57300', type: 'text', text: { body: '?resumen' } },
              { id: 'm-q', from: '57300', type: 'text', text: { body: '?resumen' } },
              { id: 'm-unauth', from: '999', type: 'text', text: { body: 'almuerzo 10 mil' } },
              { id: 'm-long', from: '57300', type: 'text', text: { body: 'a'.repeat(WHATSAPP_MAX_TEXT + 500) } },
            ],
          },
        },
      ],
    }],
  };

  const messages = extractWhatsappMessages(payload, { allowedNumbers: ['57300'], phoneId: 'pid-1', dedupCache });
  assert.equal(messages.length, 2);
  assert.equal(messages[0].isQuery, true);
  assert.equal(messages[0].text, '?resumen');
  assert.equal(messages[1].isQuery, false);
  assert.equal(messages[1].text.length, WHATSAPP_MAX_TEXT);
});

test('sendWhatsappReply cancela cuerpo no consumido y tolera errores', async () => {
  let cancelled = false;
  let capturedBody = null;
  await sendWhatsappReply('57300', 'x'.repeat(5000), {
    token: 'tok',
    phoneId: 'pid',
    fetchImpl: async (_, opts) => {
      capturedBody = JSON.parse(opts.body);
      return { ok: true, body: { cancel: async () => { cancelled = true; } } };
    },
  });
  assert.equal(cancelled, true);
  assert.equal(capturedBody.text.body.length, 4000);
});
