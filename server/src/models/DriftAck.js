import mongoose from 'mongoose';

// Never stores raw values or digests - only which key was acknowledged and why.
const ackSchema = new mongoose.Schema(
  {
    projectId: { type: mongoose.Schema.Types.ObjectId, ref: 'Project', required: true },
    environment: { type: String, enum: ['dev', 'staging', 'production'], required: true },
    key: { type: String, required: true },
    reason: { type: String, required: true, trim: true, maxlength: 500 },
  },
  { timestamps: true }
);

ackSchema.index({ projectId: 1, environment: 1, key: 1 }, { unique: true });

export const DriftAck = mongoose.model('DriftAck', ackSchema);
