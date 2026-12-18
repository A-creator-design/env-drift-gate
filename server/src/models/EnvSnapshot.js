import mongoose from 'mongoose';

const entrySchema = new mongoose.Schema(
  {
    key: { type: String, required: true },
    isSecret: { type: Boolean, required: true },
    isEmpty: { type: Boolean, required: true },
    valueHash: { type: String, default: null }, // server-only, never returned to clients
    preview: { type: String, default: null }, // null for secrets/empty values
  },
  { _id: false }
);

const snapshotSchema = new mongoose.Schema(
  {
    projectId: { type: mongoose.Schema.Types.ObjectId, ref: 'Project', required: true },
    environment: { type: String, enum: ['dev', 'staging', 'production'], required: true },
    version: { type: Number, required: true, min: 1 },
    entries: { type: [entrySchema], default: [] },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

snapshotSchema.index({ projectId: 1, environment: 1, version: 1 }, { unique: true });

// Append-only ledger: block in-place updates (deletes are only used for project cascade).
snapshotSchema.pre(['updateOne', 'updateMany', 'findOneAndUpdate', 'replaceOne'], function () {
  throw new Error('EnvSnapshot is append-only');
});

export const EnvSnapshot = mongoose.model('EnvSnapshot', snapshotSchema);
