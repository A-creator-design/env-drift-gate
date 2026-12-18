import mongoose from 'mongoose';

const ruleSchema = new mongoose.Schema(
  {
    key: { type: String, required: true, trim: true },
    required: { type: Boolean, default: true },
    type: { type: String, enum: ['string', 'port', 'url', 'boolean'], default: 'string' },
    mustBeSecret: { type: Boolean, default: false },
  },
  { _id: false }
);

const projectSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 100 },
    slug: { type: String, required: true, unique: true, lowercase: true },
    owner: { type: String, trim: true, maxlength: 100, default: '' },
    description: { type: String, trim: true, maxlength: 500, default: '' },
    rules: { type: [ruleSchema], default: [] },
  },
  { timestamps: true }
);

export const slugify = (s) =>
  String(s || '').toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

projectSchema.pre('validate', function (next) {
  if (this.name && !this.slug) this.slug = slugify(this.name);
  next();
});

export const Project = mongoose.model('Project', projectSchema);
