import 'dotenv/config';
import mongoose from 'mongoose';
import {
  AccountStatus,
  AuthProvider,
  DestinationType,
  EntityStatus,
  PlaceCategory,
  UserRole,
} from '../common/enums';
import { hashPassword } from '../common/utils/crypto.util';
import { DestinationSchema } from './schemas/destination.schema';
import { PlaceSchema } from './schemas/place.schema';
import { UserPreferenceSchema } from './schemas/user-preference.schema';
import { UserSchema } from './schemas/user.schema';

async function seed() {
  const uri = (process.env.MONGO_URI || '').trim();
  if (!uri) {
    throw new Error('MONGO_URI is required in .env');
  }

  await mongoose.connect(uri, {
    dbName: (process.env.MONGO_DB_NAME || 'routedeck').trim(),
  });

  const UserModel = mongoose.model('User', UserSchema);
  const PrefModel = mongoose.model('UserPreference', UserPreferenceSchema);
  const DestModel = mongoose.model('Destination', DestinationSchema);
  const PlaceModel = mongoose.model('Place', PlaceSchema);

  const adminEmail = (
    process.env.ADMIN_SEED_EMAIL || 'admin@routedeck.com'
  ).toLowerCase();
  const adminPassword =
    process.env.ADMIN_SEED_PASSWORD || 'Admin@RouteDeck123';

  let admin = await UserModel.findOne({ email: adminEmail }).exec();
  if (!admin) {
    admin = await UserModel.create({
      email: adminEmail,
      passwordHash: await hashPassword(adminPassword),
      displayName: 'RouteDeck Admin',
      authProvider: AuthProvider.LOCAL,
      role: UserRole.ADMIN,
      accountStatus: AccountStatus.ACTIVE,
      emailVerifiedAt: new Date(),
    });
    await PrefModel.create({
      userId: admin._id,
      homeCountry: 'IN',
      preferredCurrency: 'INR',
      preferredLanguage: 'en',
    });
    console.log(`Seeded admin user: ${adminEmail}`);
  } else {
    console.log(`Admin user already exists: ${adminEmail}`);
  }

  const seedDestinations = [
    {
      name: 'Goa',
      slug: 'goa',
      type: DestinationType.STATE,
      countryCode: 'IN',
      description: 'Popular coastal destination in India known for beaches, nightlife, and Portuguese heritage.',
      latitude: 15.2993,
      longitude: 74.124,
      timezone: 'Asia/Kolkata',
      localCurrency: 'INR',
      imageUrl: 'https://images.unsplash.com/photo-1512343879784-a960bf40e7f2',
      popularityScore: 98,
      featured: true,
      status: EntityStatus.ACTIVE,
    },
    {
      name: 'Paris',
      slug: 'paris',
      type: DestinationType.CITY,
      countryCode: 'FR',
      description: 'Capital of France, famous for art, gastronomy, and iconic landmarks.',
      latitude: 48.8566,
      longitude: 2.3522,
      timezone: 'Europe/Paris',
      localCurrency: 'EUR',
      imageUrl: 'https://images.unsplash.com/photo-1502602898657-3e91760cbb34',
      popularityScore: 99,
      featured: true,
      status: EntityStatus.ACTIVE,
    },
    {
      name: 'Tokyo',
      slug: 'tokyo',
      type: DestinationType.CITY,
      countryCode: 'JP',
      description: 'Vibrant capital of Japan blending ultramodern neon and historic temples.',
      latitude: 35.6762,
      longitude: 139.6503,
      timezone: 'Asia/Tokyo',
      localCurrency: 'JPY',
      imageUrl: 'https://images.unsplash.com/photo-1540959733332-eab4deabeeaf',
      popularityScore: 97,
      featured: true,
      status: EntityStatus.ACTIVE,
    },
  ];

  const destMap = new Map<string, string>();
  for (const d of seedDestinations) {
    const existing = await DestModel.findOne({ slug: d.slug }).exec();
    if (!existing) {
      const created = await DestModel.create(d);
      destMap.set(d.slug, created._id);
      console.log(`Seeded destination: ${d.name}`);
    } else {
      destMap.set(d.slug, existing._id);
    }
  }

  const goaId = destMap.get('goa')!;
  const parisId = destMap.get('paris')!;

  const seedPlaces = [
    {
      destinationId: goaId,
      name: 'Baga Beach',
      slug: 'baga-beach',
      category: PlaceCategory.BEACH,
      description: 'Popular beach in North Goa with water sports and shacks.',
      address: 'Baga, North Goa, Goa',
      latitude: 15.5553,
      longitude: 73.7517,
      rating: 4.5,
      images: ['https://images.unsplash.com/photo-1507525428034-b723cf961d3e'],
    },
    {
      destinationId: goaId,
      name: 'Fort Aguada',
      slug: 'fort-aguada',
      category: PlaceCategory.HISTORICAL_PLACE,
      description: '17th-century Portuguese fort overlooking the Arabian Sea.',
      address: 'Candolim, Goa',
      latitude: 15.4922,
      longitude: 73.7736,
      rating: 4.4,
      images: [],
      // Sample of the richer place details (all optional).
      shortDescription: 'Portuguese sea fort with a lighthouse and sunset views',
      reviewCount: 1800,
      tags: ['HISTORY', 'ARCHITECTURE', 'VIEWPOINT', 'SUNSET'],
      facilities: ['PARKING', 'RESTROOM'],
      tips: ['Go late afternoon for the sunset', 'Carry water, there is little shade'],
      rules: ['No drones'],
      visitDuration: { minMinutes: 45, maxMinutes: 90 },
      bestTimeToVisit: { timeOfDay: ['EVENING'], months: [11, 12, 1, 2], note: 'Cooler and dry in winter' },
      entryFee: { isFree: false, prices: [{ label: 'Adult', amount: 50, currency: 'INR' }] },
      openingHours: {
        timezone: 'Asia/Kolkata',
        weekly: ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'].map((day) => ({
          day,
          periods: [{ open: '09:30', close: '18:00' }],
        })),
        note: 'Sample hours, check before visiting',
      },
    },
    {
      destinationId: goaId,
      name: 'Thalassa Greek Taverna',
      slug: 'thalassa-goa',
      category: PlaceCategory.RESTAURANT,
      description: 'Iconic sunset waterfront dining experience in Siolim.',
      address: 'Siolim, Goa',
      latitude: 15.6194,
      longitude: 73.7568,
      rating: 4.6,
      images: [],
    },
    {
      destinationId: parisId,
      name: 'Eiffel Tower',
      slug: 'eiffel-tower',
      category: PlaceCategory.TOURIST_ATTRACTION,
      description: 'Iconic iron lattice tower on the Champ de Mars.',
      address: 'Champ de Mars, 75007 Paris, France',
      latitude: 48.8584,
      longitude: 2.2945,
      rating: 4.8,
      images: [],
      shortDescription: 'Iron lattice tower with city views from three levels',
      reviewCount: 25000,
      tags: ['LANDMARK', 'ARCHITECTURE', 'VIEWPOINT', 'ROMANTIC'],
      facilities: ['ELEVATOR', 'RESTROOM', 'FOOD_INSIDE', 'GIFT_SHOP'],
      visitDuration: { minMinutes: 90, maxMinutes: 180 },
      bestTimeToVisit: { timeOfDay: ['MORNING', 'NIGHT'] },
      entryFee: {
        isFree: false,
        prices: [
          { label: 'Adult, lift to top', amount: 35, currency: 'EUR' },
          { label: 'Youth (12-24), lift to top', amount: 17, currency: 'EUR' },
        ],
        note: 'Sample prices, check before visiting',
      },
      openingHours: {
        timezone: 'Europe/Paris',
        weekly: ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'].map((day) => ({
          day,
          periods: [{ open: '09:30', close: '23:45' }],
        })),
      },
    },
  ];

  for (const p of seedPlaces) {
    const existing = await PlaceModel.findOne({ slug: p.slug }).exec();
    if (!existing) {
      await PlaceModel.create({
        ...p,
        location: { type: 'Point', coordinates: [p.longitude, p.latitude] },
      });
      console.log(`Seeded place: ${p.name}`);
    }
  }

  await mongoose.disconnect();
  console.log('Seed completed successfully.');
}

seed().catch((err) => {
  console.error('Seed failed:', err);
  process.exit(1);
});
