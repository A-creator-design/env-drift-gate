import dns from 'node:dns';
import mongoose from 'mongoose';

// Optional workaround for networks whose DNS blocks MongoDB Atlas SRV lookups.
if (process.env.DNS_SERVERS) dns.setServers(process.env.DNS_SERVERS.split(','));

export async function connectDB(uri = process.env.MONGODB_URI) {
  if (!uri) throw new Error('MONGODB_URI is not set');
  await mongoose.connect(uri);
  return mongoose.connection;
}