import 'dotenv/config';
import mongoose from 'mongoose';
import { connectDB } from './config/db.js';
import { Project } from './models/Project.js';
import { EnvSnapshot } from './models/EnvSnapshot.js';
import { DriftAck } from './models/DriftAck.js';
import { appendSnapshot } from './controllers/projectController.js';
import { buildEntries, validatePepper } from './utils/envParser.js';

// Demo-only fake values.
const DEV = `PORT=3000
REDIS_URL=redis://localhost:6379
JWT_SECRET=demo-shared-jwt-secret-not-real
DEBUG_FLAG=
NODE_ENV=development
`;
const PROD = `PORT=8080
REIDS_URL=redis://redis.prod.internal:6379
JWT_SECRET=demo-shared-jwt-secret-not-real
DEBUG_FLAG=false
NODE_ENV=production
`;

async function seed() {
  validatePepper();
  await connectDB();

  // Idempotent: remove every previous checkout-api project plus its children first.
  const old = await Project.find({ slug: 'checkout-api' }).select('_id');
  const ids = old.map((p) => p._id);
  if (ids.length) {
    await EnvSnapshot.deleteMany({ projectId: { $in: ids } });
    await DriftAck.deleteMany({ projectId: { $in: ids } });
    await Project.deleteMany({ _id: { $in: ids } });
  }

  const project = await Project.create({
    name: 'checkout-api',
    owner: 'platform-team',
    description: 'Sample project with intentional drift',
    rules: [
      { key: 'PORT', required: true, type: 'port' },
      { key: 'REDIS_URL', required: true, type: 'url' },
      { key: 'JWT_SECRET', required: true, type: 'string', mustBeSecret: true },
    ],
  });
  await appendSnapshot(project._id, 'dev', buildEntries(DEV, project._id).entries);
  await appendSnapshot(project._id, 'production', buildEntries(PROD, project._id).entries);
  console.log(`Seeded checkout-api (${project._id}). Try the production gate: expect 422 BLOCKED.`);
}

seed()
  .catch((e) => { console.error('Seed failed:', e.message); process.exitCode = 1; })
  .finally(() => mongoose.disconnect());
