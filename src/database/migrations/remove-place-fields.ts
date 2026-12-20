/**
 * One-time cleanup: removes the fields places no longer have
 * (ticketRequired, ticketPrice, localCurrency, estimatedVisitMinutes) from
 * every document in the `places` collection. Safe to run more than once.
 *
 *   npm run migrate:remove-place-fields
 *
 * Uses MONGO_URI / MONGO_DB_NAME from the environment (or .env).
 */
import 'dotenv/config';
import mongoose from 'mongoose';
import { REMOVED_PLACE_FIELDS } from '../schemas/place.schema';

async function run() {
  const uri = process.env.MONGO_URI;
  if (!uri) throw new Error('MONGO_URI is required in .env');
  await mongoose.connect(uri, { dbName: process.env.MONGO_DB_NAME || 'routedeck' });

  const places = mongoose.connection.collection('places');
  const unset = Object.fromEntries(REMOVED_PLACE_FIELDS.map((f) => [f, '']));
  const res = await places.updateMany(
    { $or: REMOVED_PLACE_FIELDS.map((f) => ({ [f]: { $exists: true } })) },
    { $unset: unset },
  );
  console.log(
    `Removed ${REMOVED_PLACE_FIELDS.join(', ')} from ${res.modifiedCount} place(s).`,
  );
  await mongoose.disconnect();
}

run().catch(async (err) => {
  console.error('Migration failed:', err.message || err);
  await mongoose.disconnect();
  process.exit(1);
});
