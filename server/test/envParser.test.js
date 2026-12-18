import test from 'node:test';
import assert from 'node:assert/strict';
import {
  validatePepper, hashValue, digestsEqual, buildEntries, parseEnv, sanitizeSnapshot, diffEntries, similarity,
} from '../src/utils/envParser.js';

const PEPPER = 'p'.repeat(32);
const P1 = '64b000000000000000000001';
const P2 = '64b000000000000000000002';
const entries = (text, pid = P1) => buildEntries(text, pid, PEPPER).entries;

test('HMAC_PEPPER must be set and >= 32 chars', () => {
  assert.throws(() => validatePepper(undefined));
  assert.throws(() => validatePepper(''));
  assert.throws(() => validatePepper('x'.repeat(31)));
  assert.equal(validatePepper('x'.repeat(32)), 'x'.repeat(32));
});

test('HMAC is project-scoped: equal within a project, different across projects', () => {
  const a = hashValue('same-value', P1, PEPPER);
  assert.equal(a.length, 24);
  assert.ok(digestsEqual(a, hashValue('same-value', P1, PEPPER)));
  assert.ok(!digestsEqual(a, hashValue('same-value', P2, PEPPER)));
  assert.ok(!digestsEqual(a, 'short'));
});

test('sanitized snapshots leak no plaintext secrets and no valueHash', () => {
  const secret = 'super-secret-value-123';
  const e = entries(`JWT_SECRET=${secret}\nAPP_NAME=demo\n`);
  assert.equal(e.find((x) => x.key === 'JWT_SECRET').preview, null);
  const out = JSON.stringify(sanitizeSnapshot({ _id: 'x', projectId: P1, environment: 'dev', version: 1, entries: e }));
  assert.ok(!out.includes(secret));
  assert.ok(!out.includes('valueHash'));
  assert.ok(!JSON.stringify(e).includes(secret)); // stored shape holds only the digest
});

test('EMPTY_VALUE is reported separately from MISSING', () => {
  const base = entries('A_KEY_ONE=x\nREDIS_URL=redis://a\nGONE=1\n');
  const target = entries('A_KEY_ONE=x\nREDIS_URL=\n');
  const d = diffEntries(base, target);
  assert.deepEqual(d.changes.map((c) => [c.key, c.type]), [['REDIS_URL', 'EMPTY_VALUE']]);
  assert.deepEqual(d.missing.map((m) => m.key), ['GONE']);
});

test('detects REDIS_URL vs REIDS_URL typo', () => {
  assert.ok(similarity('REDIS_URL', 'REIDS_URL') >= 0.78);
  const d = diffEntries(entries('REDIS_URL=redis://a\n'), entries('REIDS_URL=redis://b\n'));
  assert.equal(d.potentialRenames.length, 1);
  assert.equal(d.potentialRenames[0].reason, 'EDIT_DISTANCE_TYPO');
});

test('identical value digest flags a rename with confidence 1', () => {
  const d = diffEntries(entries('OLD_NAME=shared-value\n'), entries('NEW_LABEL=shared-value\n'));
  assert.equal(d.potentialRenames[0].reason, 'IDENTICAL_VALUE_DIGEST');
  assert.equal(d.potentialRenames[0].confidence, 1);
});

test('no false positives: short keys or no shared token', () => {
  assert.equal(diffEntries(entries('PORT=1\n'), entries('PORTS=2\n')).potentialRenames.length, 0);
  assert.equal(diffEntries(entries('DB_HOST=a\n'), entries('API_HOST_X=b\n')).potentialRenames.length, 0);
  assert.equal(diffEntries(entries('STRIPE_PUBLIC=a\n'), entries('TWILIO_PUBLIC_ID=b\n')).potentialRenames.length, 0);
});

test('reusedSecrets detects identical secret digests across environments', () => {
  const dev = entries('JWT_SECRET=reused\nDB_PASSWORD=a\nAPI_TOKEN=\n');
  const prod = entries('JWT_SECRET=reused\nDB_PASSWORD=b\nAPI_TOKEN=\n');
  assert.deepEqual(diffEntries(dev, prod).reusedSecrets, ['JWT_SECRET']);
});

test('parseEnv handles quoted values, inline comments, and export lines', () => {
  const text = `export MY_KEY=somevalue
DB_HOST=localhost # this is a comment
SECRET_KEY="a very long secret value indeed"
PORT=3000
UNQUOTED=hello world # another comment
NESTED_KEY=foo_bar.baz`;
  const { pairs, skipped } = parseEnv(text);
  // Lines starting with "export " should have the keyword stripped, so MY_KEY appears as a key
  const keys = pairs.map((p) => p.key).sort();
  assert.deepEqual(keys, [
    'DB_HOST',
    'MY_KEY',
    'NESTED_KEY',
    'PORT',
    'SECRET_KEY',
    'UNQUOTED',
  ]);
  // All values should be captured; inline comments should be stripped
  const valuesByKey = new Map(pairs.map((p) => [p.key, p.value]));
  assert.equal(valuesByKey.get('DB_HOST'), 'localhost');
  assert.equal(valuesByKey.get('MY_KEY'), 'somevalue');
  assert.equal(valuesByKey.get('SECRET_KEY'), 'a very long secret value indeed');
  assert.equal(valuesByKey.get('PORT'), '3000');
  assert.equal(valuesByKey.get('UNQUOTED'), 'hello world');
  // Lines with comments after unquoted values should strip the comment
  // UNQUOTED value is 'hello world' (space kept, comment stripped)
  // The test above already verifies that.
  // Verify that skipped count is 0 (all lines parsed successfully)
  assert.equal(skipped, 0);
});
