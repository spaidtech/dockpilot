import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import {
  decryptSecret,
  encryptSecret,
  generateRandomHex,
  hashToken,
  maskSecret,
  redactSecrets,
  verifyGithubWebhookSignature,
} from '@dockpilot/crypto';

const MASTER_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

describe('@dockpilot/crypto', () => {
  it('encrypts and decrypts secrets with AES-256-GCM', () => {
    const secret = 'ghp_super_secret_oauth_token_12345';
    const encrypted = encryptSecret(secret, MASTER_KEY);
    assert.match(encrypted, /^v1:/);
    assert.ok(!encrypted.includes(secret));
    assert.equal(decryptSecret(encrypted, MASTER_KEY), secret);
  });

  it('rejects tampered ciphertext', () => {
    const encrypted = encryptSecret('db_password_abc', MASTER_KEY);
    const parts = encrypted.split(':');
    parts[3] = Buffer.from('tampered').toString('base64');
    assert.throws(() => decryptSecret(parts.join(':'), MASTER_KEY));
  });

  it('rejects malformed master key', () => {
    assert.throws(() => encryptSecret('hello', 'too-short'));
  });

  it('redacts secrets from log lines and masks previews', () => {
    const s = 'super_secret_value_99';
    assert.equal(redactSecrets(`Connecting with ${s} ok`, [s]), 'Connecting with [REDACTED] ok');
    assert.equal(maskSecret(s), '••••e_99');
  });

  it('verifies GitHub webhook signatures timing-safely', () => {
    const body = Buffer.from(JSON.stringify({ ref: 'refs/heads/main' }));
    const secret = 'webhook_secret_key';
    const sig = `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`;

    assert.equal(verifyGithubWebhookSignature(body, sig, secret), true);
    assert.equal(verifyGithubWebhookSignature(body, 'sha256=' + '0'.repeat(64), secret), false);
    assert.equal(verifyGithubWebhookSignature(body, undefined, secret), false);
  });

  it('hashes tokens deterministically', () => {
    const raw = generateRandomHex(16);
    assert.equal(hashToken(raw).length, 64);
    assert.equal(hashToken(raw), hashToken(raw));
  });
});
