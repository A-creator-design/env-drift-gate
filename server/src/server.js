import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import { fileURLToPath } from 'node:url';
import { connectDB } from './config/db.js';
import projectRoutes from './routes/projects.js';
import { errorHandler, notFound } from './middleware/errorHandler.js';
import { validatePepper } from './utils/envParser.js';

export const app = express();
app.use(cors({ origin: process.env.CLIENT_ORIGIN ? process.env.CLIENT_ORIGIN.split(',') : true }));
app.use(express.json({ limit: '200kb' }));

app.get('/api/health', (req, res) => res.json({ status: 'ok', uptime: process.uptime() }));
app.use('/api/projects', projectRoutes);
app.use(notFound);
app.use(errorHandler);

export async function start() {
  validatePepper(); // fail fast: no fallback secret, ever
  await connectDB();
  const port = process.env.PORT || 5000;
  return app.listen(port, () => console.log(`env-drift-gate API listening on :${port}`));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  start().catch((e) => {
    console.error('Startup failed:', e.message);
    process.exit(1);
  });
}
