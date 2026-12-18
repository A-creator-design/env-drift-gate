import { createHmac, timingSafeEqual } from 'node:crypto';

export const SECRET_RE = /SECRET|KEY|TOKEN|PASSWORD|PASS|URI|CREDENTIAL|DSN/i;
const KEY_RE = /^[A-Za-z_][A-Za-z0-9_.-]*$/;
const PREVIEW_MAX = 40;
export const TYPO_THRESHOLD = 0.78;

/* ---------- pepper + hashing ---------- */

export function validatePepper(pepper = process.env.HMAC_PEPPER) {
  if (typeof pepper !== 'string' || pepper.length < 32) {
    throw new Error('HMAC_PEPPER must be set and at least 32 characters long');
  }
  return pepper;
}

export const isSecretKey = (key) => SECRET_RE.test(key);

/** HMAC-SHA256 keyed with `${pepper}:${projectId}`, truncated to 24 hex chars. */
export function hashValue(value, projectId, pepper = process.env.HMAC_PEPPER) {
  validatePepper(pepper);
  return createHmac('sha256', `${pepper}:${projectId}`).update(String(value)).digest('hex').slice(0, 24);
}

/** Constant-time digest comparison (length check first, as timingSafeEqual requires). */
export function digestsEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/* ---------- parsing ---------- */

export function parseEnv(text) {
  const map = new Map();
  let skipped = 0;
  for (const raw of String(text).split(/\r?\n/)) {
    let line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    if (line.startsWith('export ')) line = line.slice(7).trim();
    const i = line.indexOf('=');
    if (i < 1) { skipped++; continue; }
    const key = line.slice(0, i).trim();
    if (!KEY_RE.test(key)) { skipped++; continue; }
    let v = line.slice(i + 1).trim();
    const q = v[0];
    if ((q === '"' || q === "'") && v.lastIndexOf(q) > 0) v = v.slice(1, v.lastIndexOf(q));
    else v = v.replace(/\s+#.*$/, '').trim();
    map.set(key, v); // later duplicates win
  }
  return { pairs: [...map].map(([key, value]) => ({ key, value })), skipped };
}

/** Turns raw .env text into storable entries. Raw text and plaintext secrets are never kept. */
export function buildEntries(text, projectId, pepper = process.env.HMAC_PEPPER) {
  const { pairs, skipped } = parseEnv(text);
  const entries = pairs.map(({ key, value }) => {
    const isSecret = isSecretKey(key);
    const isEmpty = value === '';
    return {
      key,
      isSecret,
      isEmpty,
      valueHash: isEmpty ? null : hashValue(value, projectId, pepper),
      preview: isSecret || isEmpty ? null : value.length > PREVIEW_MAX ? `${value.slice(0, PREVIEW_MAX)}…` : value,
    };
  });
  return { entries, skipped };
}

/** Whitelist-based: valueHash can never leak through here. */
export function sanitizeSnapshot(snap) {
  const o = typeof snap.toObject === 'function' ? snap.toObject() : snap;
  return {
    id: String(o._id),
    projectId: String(o.projectId),
    environment: o.environment,
    version: o.version,
    createdAt: o.createdAt,
    entries: (o.entries || []).map(({ key, isSecret, isEmpty, preview }) => ({ key, isSecret, isEmpty, preview })),
  };
}

/* ---------- similarity ---------- */

/**
 * Optimal-string-alignment distance (Levenshtein + adjacent transposition).
 * Transposition matters: REDIS_URL vs REIDS_URL is 2 edits under plain Levenshtein
 * (similarity 0.778 < 0.78) but 1 edit here (similarity 0.889).
 */
export function editDistance(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...new Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
      }
    }
  }
  return d[a.length][b.length];
}

export const similarity = (a, b) => {
  const x = a.toUpperCase();
  const y = b.toUpperCase();
  return 1 - editDistance(x, y) / Math.max(x.length, y.length, 1);
};

function isTypoCandidate(a, b) {
  if (a.length < 5 || b.length < 5) return false;
  const ta = a.toUpperCase().split('_');
  const tb = b.toUpperCase().split('_');
  const sharesToken = ta[0] === tb[0] || ta.at(-1) === tb.at(-1);
  return sharesToken && similarity(a, b) >= TYPO_THRESHOLD;
}

/* ---------- diff ---------- */

/** Compares two entry lists (which still carry valueHash); output is hash-free. */
export function diffEntries(base, target) {
  const bm = new Map(base.map((e) => [e.key, e]));
  const tm = new Map(target.map((e) => [e.key, e]));
  const brief = (e) => ({ key: e.key, isSecret: e.isSecret, isEmpty: e.isEmpty });
  const changes = [];
  const reusedSecrets = [];

  for (const b of base) {
    const t = tm.get(b.key);
    if (!t) continue;
    const common = { key: b.key, isSecret: b.isSecret, base: b.preview, target: t.preview, baseEmpty: b.isEmpty, targetEmpty: t.isEmpty };
    if (b.isEmpty !== t.isEmpty) changes.push({ ...common, type: 'EMPTY_VALUE' });
    else if (!b.isEmpty && !digestsEqual(b.valueHash, t.valueHash)) changes.push({ ...common, type: 'CHANGED' });
    else if (!b.isEmpty && b.isSecret) reusedSecrets.push(b.key);
  }

  const missing = base.filter((e) => !tm.has(e.key)); // in base, absent from target
  const extra = target.filter((e) => !bm.has(e.key)); // in target, absent from base
  const potentialRenames = [];
  for (const m of missing) {
    for (const e of extra) {
      if (!m.isEmpty && !e.isEmpty && digestsEqual(m.valueHash, e.valueHash)) {
        potentialRenames.push({ from: m.key, to: e.key, reason: 'IDENTICAL_VALUE_DIGEST', confidence: 1 });
      } else if (isTypoCandidate(m.key, e.key)) {
        potentialRenames.push({ from: m.key, to: e.key, reason: 'EDIT_DISTANCE_TYPO', confidence: Math.round(similarity(m.key, e.key) * 100) / 100 });
      }
    }
  }
  potentialRenames.sort((x, y) => y.confidence - x.confidence);

  return { changes, missing: missing.map(brief), extra: extra.map(brief), potentialRenames, reusedSecrets };
}
