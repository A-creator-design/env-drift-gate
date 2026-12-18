import { Project } from '../models/Project.js';
import { EnvSnapshot } from '../models/EnvSnapshot.js';
import { DriftAck } from '../models/DriftAck.js';
import { HttpError } from '../middleware/errorHandler.js';
import { buildEntries, sanitizeSnapshot, diffEntries, validatePepper } from '../utils/envParser.js';

export const ENVS = ['dev', 'staging', 'production'];
const OID = /^[a-f\d]{24}$/i;
const KEY = /^[A-Za-z_][A-Za-z0-9_.-]{0,199}$/;

/** router.param handler: reject malformed ids before touching the DB. */
export function validateId(req, res, next, id) {
  return OID.test(id) ? next() : next(new HttpError(400, 'Invalid project id'));
}

const checkEnv = (env) => {
  if (!ENVS.includes(env)) throw new HttpError(400, `environment must be one of: ${ENVS.join(', ')}`);
  return env;
};

async function findProject(id) {
  const p = await Project.findById(id);
  if (!p) throw new HttpError(404, 'Project not found');
  return p;
}

/** Append-only version bump; retries if two writers race for the same version. */
export async function appendSnapshot(projectId, environment, entries) {
  for (let i = 0; i < 5; i++) {
    const last = await EnvSnapshot.findOne({ projectId, environment }).sort({ version: -1 });
    try {
      return await EnvSnapshot.create({ projectId, environment, version: (last?.version ?? 0) + 1, entries });
    } catch (e) {
      if (e.code !== 11000 || i === 4) throw e;
    }
  }
}

/* ---------- projects ---------- */

export async function listProjects(req, res) {
  res.json(await Project.find().sort({ createdAt: -1 }));
}

export async function createProject(req, res) {
  const { name, owner, description, rules } = req.body || {};
  if (typeof name !== 'string' || !name.trim()) throw new HttpError(400, 'name is required');
  const project = await Project.create({ name, owner, description, rules });
  res.status(201).json(project);
}

export async function deleteProject(req, res) {
  const project = await Project.findById(req.params.id);
  if (!project) throw new HttpError(404, 'Project not found');
  await Promise.all([
    EnvSnapshot.deleteMany({ projectId: project._id }),
    DriftAck.deleteMany({ projectId: project._id }),
  ]);
  await Project.deleteOne({ _id: project._id });
  res.json({ deleted: true });
}

/* ---------- snapshots ---------- */

export async function listSnapshots(req, res) {
  await findProject(req.params.id);
  const q = { projectId: req.params.id };
  if (req.query.environment) q.environment = checkEnv(String(req.query.environment));
  const snaps = await EnvSnapshot.find(q).sort({ environment: 1, version: -1 });
  res.json(snaps.map(sanitizeSnapshot));
}

export async function createSnapshot(req, res) {
  const { environment, rawText } = req.body || {};
  checkEnv(environment);
  if (typeof rawText !== 'string' || !rawText.trim()) throw new HttpError(400, 'rawText is required');
  validatePepper();
  const project = await findProject(req.params.id);
  const { entries, skipped } = buildEntries(rawText, project._id);
  if (!entries.length) throw new HttpError(400, 'No valid KEY=VALUE lines found');
  const snap = await appendSnapshot(project._id, environment, entries);
  res.status(201).json({ ...sanitizeSnapshot(snap), skippedLines: skipped });
}

export async function rollback(req, res) {
  const environment = checkEnv(req.params.env);
  const version = Number(req.params.version);
  if (!Number.isInteger(version) || version < 1) throw new HttpError(400, 'Invalid version');
  const project = await findProject(req.params.id);
  const old = await EnvSnapshot.findOne({ projectId: project._id, environment, version });
  if (!old) throw new HttpError(404, 'Snapshot version not found');
  const snap = await appendSnapshot(project._id, environment, old.toObject().entries);
  res.status(201).json(sanitizeSnapshot(snap));
}

/* ---------- diff ---------- */

async function resolveRef(projectId, ref) {
  const m = /^(dev|staging|production)@(latest|\d+)$/.exec(String(ref || ''));
  if (!m) throw new HttpError(400, 'Invalid reference; use <env>@latest or <env>@<version>');
  const q = { projectId, environment: m[1] };
  const snap = m[2] === 'latest'
    ? await EnvSnapshot.findOne(q).sort({ version: -1 })
    : await EnvSnapshot.findOne({ ...q, version: Number(m[2]) });
  if (!snap) throw new HttpError(404, `No snapshot found for ${m[1]}@${m[2]}`);
  return snap;
}

export async function diff(req, res) {
  const project = await findProject(req.params.id);
  const [base, target] = await Promise.all([
    resolveRef(project._id, req.query.base),
    resolveRef(project._id, req.query.target),
  ]);
  const result = diffEntries(base.toObject().entries, target.toObject().entries);
  const acks = await DriftAck.find({ projectId: project._id, environment: target.environment });
  const ackMap = new Map(acks.map((a) => [a.key, a.reason]));
  const mark = (item) => ({ ...item, acknowledged: ackMap.has(item.key), ackReason: ackMap.get(item.key) ?? null });
  res.json({
    base: { environment: base.environment, version: base.version },
    target: { environment: target.environment, version: target.version },
    changes: result.changes.map(mark),
    missing: result.missing.map(mark),
    extra: result.extra.map(mark),
    potentialRenames: result.potentialRenames,
    reusedSecrets: result.reusedSecrets,
  });
}

/* ---------- acknowledgements ---------- */

export async function ack(req, res) {
  const { environment, key, reason } = req.body || {};
  checkEnv(environment);
  if (typeof key !== 'string' || !KEY.test(key)) throw new HttpError(400, 'A valid key is required');
  if (typeof reason !== 'string' || !reason.trim() || reason.length > 500) throw new HttpError(400, 'reason is required (max 500 chars)');
  const project = await findProject(req.params.id);
  const doc = await DriftAck.findOneAndUpdate(
    { projectId: project._id, environment, key },
    { $set: { reason: reason.trim() } },
    { upsert: true, new: true, runValidators: true, setDefaultsOnInsert: true }
  );
  res.json(doc);
}

/* ---------- gate + template ---------- */

export async function gate(req, res) {
  const environment = checkEnv(req.params.env);
  const project = await findProject(req.params.id);
  const snap = await EnvSnapshot.findOne({ projectId: project._id, environment }).sort({ version: -1 });
  let issues = [];
  if (!snap) {
    issues.push({ code: 'NO_SNAPSHOT', message: `No snapshot recorded for ${environment}` });
  } else {
    const entries = new Map(snap.entries.map((e) => [e.key, e]));
    for (const r of project.rules) {
      const e = entries.get(r.key);
      if (!e) {
        if (r.required) issues.push({ code: 'MISSING', key: r.key, message: `${r.key} is required but missing` });
        continue;
      }
      if (e.isEmpty && r.required) issues.push({ code: 'EMPTY_VALUE', key: r.key, message: `${r.key} is required but empty` });
      if (r.mustBeSecret && !e.isSecret) issues.push({ code: 'MUST_BE_SECRET', key: r.key, message: `${r.key} must be treated as a secret` });
    }
  }
  const acked = new Set((await DriftAck.find({ projectId: project._id, environment })).map((a) => a.key));
  issues = issues.filter((i) => !i.key || !acked.has(i.key));
  const blocked = issues.length > 0;
  res.status(blocked ? 422 : 200).json({
    status: blocked ? 'BLOCKED' : 'PASS',
    environment,
    version: snap?.version ?? null,
    issues,
  });
}

export async function template(req, res) {
  const environment = checkEnv(String(req.query.environment || 'dev'));
  const project = await findProject(req.params.id);
  const snap = await EnvSnapshot.findOne({ projectId: project._id, environment }).sort({ version: -1 });
  const keys = new Set([...project.rules.map((r) => r.key), ...(snap?.entries.map((e) => e.key) ?? [])]);
  res.set({
    'Content-Type': 'text/plain; charset=utf-8',
    'Content-Disposition': 'attachment; filename=".env.example"',
  });
  res.send([...keys].map((k) => `${k}=`).join('\n') + '\n');
}
