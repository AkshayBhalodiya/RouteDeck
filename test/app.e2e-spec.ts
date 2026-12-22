import { ValidationPipe } from '@nestjs/common';
import { NestExpressApplication } from '@nestjs/platform-express';
import { Test, TestingModule } from '@nestjs/testing';
import { getConnectionToken } from '@nestjs/mongoose';
import { Connection } from 'mongoose';
import request = require('supertest');
import { AppModule } from '../src/app.module';
import { PlaceLookupService } from '../src/integrations/place-lookup/place-lookup.service';
import {
  DestinationType,
  ExpenseCategory,
  ItineraryItemType,
  NoteVisibility,
  PlaceCategory,
  SavedItemType,
  TripRole,
  UserRole,
} from '../src/common/enums';

describe('RouteDeck Backend End-to-End Tests (MongoDB)', () => {
  let app: NestExpressApplication;
  let connection: Connection;

  const runId = Date.now();
  const userEmail = `e2e.user.${runId}@routedeck.test`;
  const friendEmail = `e2e.friend.${runId}@routedeck.test`;
  const adminEmail = `e2e.admin.${runId}@routedeck.test`;
  const password = 'StrongPassword@123';

  let userToken = '';
  let userRefresh = '';
  let userId = '';

  let friendToken = '';
  let friendId = '';

  let adminToken = '';

  let destinationId = '';
  let placeId = '';
  let savedItemId = '';
  let tripId = '';
  let dayId = '';
  let item1Id = '';
  let item2Id = '';
  let privateNoteId = '';
  let expenseId = '';
  let aiJobId = '';

  const editorEmail = `e2e.editor.${runId}@routedeck.test`;
  let editorToken = '';
  let secondPlaceId = '';
  const richPlaceIdForMaster = () => secondPlaceId;

  /** New admin places start as DRAFT; publish them so the public API can see them. */
  const publishPlace = (id: string) =>
    request(app.getHttpServer())
      .post(`/api/v1/admin/places/${id}/publish`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(201);

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    await app.init();
    connection = app.get<Connection>(getConnectionToken());
  });

  afterAll(async () => {
    // Clean up test records created during this E2E run
    if (connection?.readyState === 1) {
      await Promise.all([
        connection.collection('users').deleteMany({
          email: { $in: [userEmail, friendEmail, adminEmail, editorEmail] },
        }),
        connection.collection('destinations').deleteMany({
          slug: { $regex: `^e2e-goa-${runId}` },
        }),
        connection.collection('places').deleteMany({
          slug: { $regex: `^e2e-baga-${runId}` },
        }),
        connection.collection('place_master_data').deleteMany({
          value: { $regex: `^E2E_${runId}` },
        }),
        connection.collection('media_files').deleteMany({ originalName: { $regex: `^e2e-${runId}` } }),
        connection.collection('place_reports').deleteMany({
          userId: { $in: [userId, friendId] },
        }),
        tripId
          ? connection.collection('trips').deleteMany({ _id: tripId as any })
          : Promise.resolve(),
      ]);
    }
    await app.close();
  });

  describe('1. Health & Auth', () => {
    it('GET /api/v1/health -> 200 connected to MongoDB', async () => {
      const res = await request(app.getHttpServer())
        .get('/api/v1/health')
        .expect(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.database).toBe('connected');
    });

    it('POST /api/v1/auth/register -> 201', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/v1/auth/register')
        .send({
          displayName: 'E2E User',
          email: userEmail,
          password,
        })
        .expect(201);

      expect(res.body.success).toBe(true);
      expect(res.body.data.accessToken).toBeDefined();
      expect(res.body.data.refreshToken).toBeDefined();
      userToken = res.body.data.accessToken;
      userRefresh = res.body.data.refreshToken;
      userId = res.body.data.user.id;
    });

    it('POST /api/v1/auth/register duplicate email -> 409', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/v1/auth/register')
        .send({
          displayName: 'E2E User Dup',
          email: userEmail,
          password,
        })
        .expect(409);

      expect(res.body.success).toBe(false);
    });

    it('POST /api/v1/auth/login invalid credentials -> 401', async () => {
      await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({ email: userEmail, password: 'WrongPassword!' })
        .expect(401);
    });

    it('POST /api/v1/auth/refresh -> rotates token and detects reuse', async () => {
      const oldRefresh = userRefresh;
      const res = await request(app.getHttpServer())
        .post('/api/v1/auth/refresh')
        .send({ refreshToken: oldRefresh })
        .expect(200);

      expect(res.body.data.accessToken).toBeDefined();
      expect(res.body.data.refreshToken).not.toBe(oldRefresh);
      userToken = res.body.data.accessToken;
      userRefresh = res.body.data.refreshToken;

      // Reuse detection: presenting oldRefresh again should fail with 401 and revoke sessions
      await request(app.getHttpServer())
        .post('/api/v1/auth/refresh')
        .send({ refreshToken: oldRefresh })
        .expect(401);

      // Re-login to get fresh session
      const loginRes = await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({ email: userEmail, password, deviceName: 'E2E Device' })
        .expect(200);
      userToken = loginRes.body.data.accessToken;
      userRefresh = loginRes.body.data.refreshToken;
    });

    it('GET /api/v1/auth/me -> returns authenticated user', async () => {
      const res = await request(app.getHttpServer())
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${userToken}`)
        .expect(200);
      expect(res.body.data.email).toBe(userEmail);
    });
  });

  describe('2. Users & Preferences', () => {
    it('PUT /api/v1/users/me -> updates profile', async () => {
      const res = await request(app.getHttpServer())
        .put('/api/v1/users/me')
        .set('Authorization', `Bearer ${userToken}`)
        .send({ displayName: 'E2E Updated' })
        .expect(200);
      expect(res.body.data.displayName).toBe('E2E Updated');
    });

    it('PUT /api/v1/users/me/preferences -> saves homeCountry & currency', async () => {
      const res = await request(app.getHttpServer())
        .put('/api/v1/users/me/preferences')
        .set('Authorization', `Bearer ${userToken}`)
        .send({
          homeCountry: 'IN',
          preferredCurrency: 'INR',
          travelStyle: ['BEACH', 'ADVENTURE'],
        })
        .expect(200);
      expect(res.body.data.homeCountry).toBe('IN');
      expect(res.body.data.preferredCurrency).toBe('INR');
    });
  });

  describe('3. Admin, Destinations, Places, Search, Saved', () => {
    beforeAll(async () => {
      // Register friend & admin, promote admin directly in DB
      const friendReg = await request(app.getHttpServer())
        .post('/api/v1/auth/register')
        .send({ displayName: 'E2E Friend', email: friendEmail, password })
        .expect(201);
      friendToken = friendReg.body.data.accessToken;
      friendId = friendReg.body.data.user.id;

      await request(app.getHttpServer())
        .post('/api/v1/auth/register')
        .send({ displayName: 'E2E Admin', email: adminEmail, password })
        .expect(201);

      await connection
        .collection('users')
        .updateOne({ email: adminEmail }, { $set: { role: UserRole.ADMIN } });

      const adminLogin = await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({ email: adminEmail, password })
        .expect(200);
      adminToken = adminLogin.body.data.accessToken;
    });

    it('Non-admin cannot create destination -> 403', async () => {
      await request(app.getHttpServer())
        .post('/api/v1/admin/destinations')
        .set('Authorization', `Bearer ${userToken}`)
        .send({
          name: 'Blocked',
          slug: `blocked-${runId}`,
          type: DestinationType.CITY,
          countryCode: 'IN',
          latitude: 15,
          longitude: 74,
          timezone: 'Asia/Kolkata',
          localCurrency: 'INR',
        })
        .expect(403);
    });

    it('Admin creates destination & place -> 201', async () => {
      const destRes = await request(app.getHttpServer())
        .post('/api/v1/admin/destinations')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          name: 'E2E Goa',
          slug: `e2e-goa-${runId}`,
          type: DestinationType.STATE,
          countryCode: 'IN',
          description: 'Coastal paradise',
          latitude: 15.2993,
          longitude: 74.124,
          timezone: 'Asia/Kolkata',
          localCurrency: 'INR',
          featured: true,
        })
        .expect(201);
      destinationId = destRes.body.data.id;

      const placeRes = await request(app.getHttpServer())
        .post('/api/v1/admin/places')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          destinationId,
          name: 'E2E Baga Beach',
          slug: `e2e-baga-${runId}`,
          category: PlaceCategory.BEACH,
          latitude: 15.5553,
          longitude: 73.7517,
          rating: 4.6,
        })
        .expect(201);
      placeId = placeRes.body.data.id;
      await publishPlace(placeId);
    });

    it('GET /api/v1/places/nearby & /api/v1/search -> returns created data', async () => {
      const nearby = await request(app.getHttpServer())
        .get('/api/v1/places/nearby?latitude=15.55&longitude=73.75&radiusKm=20')
        .expect(200);
      expect(nearby.body.data.some((p: any) => p.id === placeId)).toBe(true);

      const search = await request(app.getHttpServer())
        .get('/api/v1/search?q=E2E')
        .expect(200);
      expect(search.body.data.destinations.length).toBeGreaterThan(0);
    });

    it('POST /api/v1/users/me/saved -> saves destination & prevents duplicate', async () => {
      const saveRes = await request(app.getHttpServer())
        .post('/api/v1/users/me/saved')
        .set('Authorization', `Bearer ${userToken}`)
        .send({ itemType: SavedItemType.DESTINATION, itemId: destinationId })
        .expect(201);
      savedItemId = saveRes.body.data.id;

      await request(app.getHttpServer())
        .post('/api/v1/users/me/saved')
        .set('Authorization', `Bearer ${userToken}`)
        .send({ itemType: SavedItemType.DESTINATION, itemId: destinationId })
        .expect(409);

      await request(app.getHttpServer())
        .delete(`/api/v1/users/me/saved/${savedItemId}`)
        .set('Authorization', `Bearer ${userToken}`)
        .expect(200);
    });
  });

  describe('4. Trips, Sharing, Itinerary, Notes & Budget', () => {
    it('POST /api/v1/trips -> validates dates and creates trip', async () => {
      await request(app.getHttpServer())
        .post('/api/v1/trips')
        .set('Authorization', `Bearer ${userToken}`)
        .send({
          name: 'Invalid Trip',
          destinationId,
          startDate: '2027-01-15',
          endDate: '2027-01-10',
        })
        .expect(400);

      const res = await request(app.getHttpServer())
        .post('/api/v1/trips')
        .set('Authorization', `Bearer ${userToken}`)
        .send({
          name: 'E2E Goa Trip',
          destinationId,
          startDate: '2027-01-10',
          endDate: '2027-01-15',
          budget: { amount: 30000, currency: 'INR' },
          travelersCount: 2,
        })
        .expect(201);

      tripId = res.body.data.id;
      expect(res.body.data.ownerId).toBe(userId);
    });

    it('Sharing: invite friend as VIEWER -> friend accepts -> VIEWER cannot edit -> upgrade to EDITOR', async () => {
      const invRes = await request(app.getHttpServer())
        .post(`/api/v1/trips/${tripId}/invitations`)
        .set('Authorization', `Bearer ${userToken}`)
        .send({ email: friendEmail, role: TripRole.VIEWER })
        .expect(201);

      const invitationId = invRes.body.data.invitationId;

      await request(app.getHttpServer())
        .post(`/api/v1/trips/invitations/${invitationId}/accept`)
        .set('Authorization', `Bearer ${friendToken}`)
        .expect(201);

      // Viewer cannot edit trip
      await request(app.getHttpServer())
        .put(`/api/v1/trips/${tripId}`)
        .set('Authorization', `Bearer ${friendToken}`)
        .send({ name: 'Hacked' })
        .expect(403);

      // Owner upgrades friend to EDITOR
      await request(app.getHttpServer())
        .patch(`/api/v1/trips/${tripId}/members/${friendId}/role`)
        .set('Authorization', `Bearer ${userToken}`)
        .send({ role: TripRole.EDITOR })
        .expect(200);
    });

    it('Itinerary: add day, add items, reorder items', async () => {
      const dayRes = await request(app.getHttpServer())
        .post(`/api/v1/trips/${tripId}/itinerary/days`)
        .set('Authorization', `Bearer ${userToken}`)
        .send({ dayNumber: 1, date: '2027-01-10', title: 'North Goa' })
        .expect(201);
      dayId = dayRes.body.data.id;

      const i1 = await request(app.getHttpServer())
        .post(`/api/v1/trips/${tripId}/itinerary/items`)
        .set('Authorization', `Bearer ${userToken}`)
        .send({
          dayId,
          type: ItineraryItemType.PLACE,
          placeId,
          name: 'Morning Beach',
          startTime: '09:00',
          endTime: '11:00',
        })
        .expect(201);
      item1Id = i1.body.data.id;

      const i2 = await request(app.getHttpServer())
        .post(`/api/v1/trips/${tripId}/itinerary/items`)
        .set('Authorization', `Bearer ${userToken}`)
        .send({
          dayId,
          type: ItineraryItemType.RESTAURANT,
          name: 'Lunch Shack',
          startTime: '12:00',
          endTime: '13:30',
        })
        .expect(201);
      item2Id = i2.body.data.id;

      await request(app.getHttpServer())
        .patch(`/api/v1/trips/${tripId}/itinerary/reorder`)
        .set('Authorization', `Bearer ${userToken}`)
        .send({ dayId, itemIds: [item2Id, item1Id] })
        .expect(200);

      const itin = await request(app.getHttpServer())
        .get(`/api/v1/trips/${tripId}/itinerary`)
        .set('Authorization', `Bearer ${userToken}`)
        .expect(200);
      expect(itin.body.data.days[0].items[0].id).toBe(item2Id);
    });

    it('Notes: private note is hidden from other members', async () => {
      const noteRes = await request(app.getHttpServer())
        .post(`/api/v1/trips/${tripId}/notes`)
        .set('Authorization', `Bearer ${userToken}`)
        .send({
          title: 'Secret Gift',
          content: 'Surprise',
          visibility: NoteVisibility.PRIVATE,
        })
        .expect(201);
      privateNoteId = noteRes.body.data.id;

      const friendNotes = await request(app.getHttpServer())
        .get(`/api/v1/trips/${tripId}/notes`)
        .set('Authorization', `Bearer ${friendToken}`)
        .expect(200);
      expect(
        friendNotes.body.data.some((n: any) => n.id === privateNoteId),
      ).toBe(false);
    });

    it('Budget & Expenses: decimal-safe calculation', async () => {
      const expRes = await request(app.getHttpServer())
        .post(`/api/v1/trips/${tripId}/expenses`)
        .set('Authorization', `Bearer ${userToken}`)
        .send({
          title: 'Hotel',
          category: ExpenseCategory.HOTEL,
          amount: 8500.5,
          currency: 'INR',
          expenseDate: '2027-01-10',
        })
        .expect(201);
      expenseId = expRes.body.data.id;

      const summary = await request(app.getHttpServer())
        .get(`/api/v1/trips/${tripId}/budget`)
        .set('Authorization', `Bearer ${userToken}`)
        .expect(200);

      expect(summary.body.data.totalBudget).toBe(30000);
      expect(summary.body.data.totalSpent).toBe(8500.5);
      expect(summary.body.data.remainingBudget).toBe(21499.5);
    });
  });

  describe('6. Place details, filters, enums, itinerary v2 & reports', () => {
    let richPlaceId = '';
    let closedPlaceId = '';
    let day2Id = '';
    let day3Id = '';

    const weekly = (days: string[], open = '09:00', close = '17:00') =>
      ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'].map((day) =>
        days.includes(day)
          ? { day, periods: [{ open, close }] }
          : { day, closed: true },
      );

    it('GET /api/v1/meta/place-enums -> lists categories, tags, facilities, days', async () => {
      const res = await request(app.getHttpServer())
        .get('/api/v1/meta/place-enums')
        .expect(200);
      const d = res.body.data;
      expect(d.categories.some((c: any) => c.value === 'BEACH' && c.label)).toBe(true);
      expect(d.tags.some((t: any) => t.value === 'SUNSET')).toBe(true);
      expect(d.facilities.some((f: any) => f.value === 'PARKING')).toBe(true);
      expect(d.days.map((x: any) => x.value)).toEqual(['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN']);
      expect(d.statuses.map((x: any) => x.value)).not.toContain('INACTIVE');
    });

    it('Admin creates a rich place; GET /places/:id returns the new fields', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/v1/admin/places')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          destinationId,
          name: 'E2E Fort Aguada',
          slug: `e2e-baga-${runId}-fort`,
          category: PlaceCategory.HISTORICAL_PLACE,
          latitude: 15.4925,
          longitude: 73.7737,
          rating: 4.4,
          reviewCount: 900,
          shortDescription: 'Portuguese fort with a lighthouse',
          media: [
            { url: 'https://img.test/a.jpg', caption: 'Walls', credit: '© E2E', order: 2 },
            { url: 'https://img.test/b.jpg', caption: 'Lighthouse', credit: '© E2E', isCover: true, order: 1 },
          ],
          // Tuesday only, 10:00–12:00 (2027-01-12 is a Tuesday)
          openingHours: { weekly: weekly(['TUE'], '10:00', '12:00'), note: 'Last entry 11:30' },
          entryFee: { prices: [{ label: 'Adult', amount: 50, currency: 'inr' }] },
          visitDuration: { minMinutes: 45, maxMinutes: 90 },
          bestTimeToVisit: { timeOfDay: ['MORNING'], months: [11, 12, 1] },
          tags: ['HISTORY', 'VIEWPOINT'],
          facilities: ['PARKING'],
          tips: ['Carry water'],
          contactInfo: { phone: '+91 832 000 0000', website: 'https://fort.test' },
          lastVerifiedAt: '2026-12-01',
        })
        .expect(201);
      richPlaceId = res.body.data.id;
      await publishPlace(richPlaceId);

      const detail = await request(app.getHttpServer())
        .get(`/api/v1/places/${richPlaceId}`)
        .expect(200);
      const p = detail.body.data;
      expect(p.status).toBe('ACTIVE');
      expect(p.openingHours.timezone).toBe('Asia/Kolkata');
      expect(p.media[0]).toMatchObject({ url: 'https://img.test/b.jpg', credit: '© E2E', isCover: true, order: 1 });
      expect(p.images[0]).toBe('https://img.test/b.jpg');
      expect(p.entryFee).toMatchObject({ isFree: false, prices: [{ label: 'Adult', amount: 50, currency: 'INR' }] });
      expect(p.visitDuration).toEqual({ minMinutes: 45, maxMinutes: 90 });
      expect(p.contactInfo.phone).toBe('+91 832 000 0000');
      expect(p.ticketRequired).toBeUndefined();

      // The older place has none of the optional sections, so they are left out.
      const plain = await request(app.getHttpServer()).get(`/api/v1/places/${placeId}`).expect(200);
      expect(plain.body.data.media).toBeUndefined();
      expect(plain.body.data.openingHours).toBeUndefined();
      expect(plain.body.data.entryFee).toBeUndefined();
    });

    it('Admin place validation returns clear field errors', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/v1/admin/places')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          destinationId,
          name: 'E2E Bad',
          slug: `e2e-baga-${runId}-bad`,
          category: PlaceCategory.MUSEUM,
          latitude: 15,
          longitude: 74,
          tags: ['NOT_A_TAG'],
          visitDuration: { minMinutes: 90, maxMinutes: 30 },
        })
        .expect(400);
      expect(JSON.stringify(res.body)).toContain('tags');
    });

    it('Admin creates a temporarily closed free place', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/v1/admin/places')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          destinationId,
          name: 'E2E Closed Museum',
          slug: `e2e-baga-${runId}-museum`,
          category: PlaceCategory.MUSEUM,
          latitude: 15.5,
          longitude: 73.8,
          rating: 3.9,
          status: 'TEMPORARILY_CLOSED',
          statusNote: 'Renovation until March',
          entryFee: { isFree: true },
          visitDuration: { minMinutes: 30, maxMinutes: 60 },
          tags: ['HISTORY'],
          openingHours: { weekly: weekly(['MON', 'TUE', 'WED']) },
        })
        .expect(201);
      closedPlaceId = res.body.data.id;
      await publishPlace(closedPlaceId);
    });

    it('Destination places: summaries, filters and sorting', async () => {
      const base = `/api/v1/destinations/${destinationId}/places`;
      const all = await request(app.getHttpServer()).get(base).expect(200);
      const fort = all.body.data.find((p: any) => p.id === richPlaceId);
      expect(fort).toEqual({
        id: richPlaceId,
        name: 'E2E Fort Aguada',
        category: PlaceCategory.HISTORICAL_PLACE,
        status: 'ACTIVE',
        coverImage: { url: 'https://img.test/b.jpg', caption: 'Lighthouse' },
        rating: 4.4,
        isFree: false,
        visitDuration: { minMinutes: 45, maxMinutes: 90 },
      });
      expect(all.body.data[0].rating).toBeGreaterThanOrEqual(all.body.data[1].rating);

      const ids = async (qs: string) =>
        (await request(app.getHttpServer()).get(`${base}?${qs}`).expect(200)).body.data.map((p: any) => p.id);

      expect(await ids('tags=HISTORY')).toEqual(expect.arrayContaining([richPlaceId, closedPlaceId]));
      expect(await ids('tags=VIEWPOINT,SUNSET')).toEqual([richPlaceId]);
      expect(await ids('isFree=true')).toEqual([closedPlaceId]);
      expect(await ids('openOn=TUE')).toEqual([richPlaceId]); // the closed museum is excluded
      expect(await ids('openOn=MON')).toEqual([]);
      expect(await ids('maxDurationMinutes=40')).toEqual([closedPlaceId]);
      expect((await ids('sort=popularity'))[0]).toBe(richPlaceId);

      const near = await ids('sort=distance&latitude=15.4925&longitude=73.7737');
      expect(near[0]).toBe(richPlaceId);

      const bad = await request(app.getHttpServer()).get(`${base}?sort=distance`).expect(400);
      expect(bad.body.error.details.map((d: any) => d.field)).toContain('latitude');
      await request(app.getHttpServer()).get(`${base}?openOn=FUNDAY`).expect(400);

      const search = await request(app.getHttpServer())
        .get('/api/v1/places/search?q=Fort&tags=HISTORY')
        .expect(200);
      expect(search.body.data.map((p: any) => p.id)).toEqual([richPlaceId]);
    });

    it('Itinerary: add item from placeId only, with warnings and validation', async () => {
      const d2 = await request(app.getHttpServer())
        .post(`/api/v1/trips/${tripId}/itinerary/days`)
        .set('Authorization', `Bearer ${userToken}`)
        .send({ dayNumber: 2, date: '2027-01-12', title: 'Forts' })
        .expect(201);
      day2Id = d2.body.data.id;

      const outside = await request(app.getHttpServer())
        .post(`/api/v1/trips/${tripId}/itinerary/days`)
        .set('Authorization', `Bearer ${userToken}`)
        .send({ dayNumber: 9, date: '2027-02-01', title: 'Too late' })
        .expect(400);
      expect(outside.body.error.details[0].field).toBe('date');

      const auto = await request(app.getHttpServer())
        .post(`/api/v1/trips/${tripId}/itinerary/items`)
        .set('Authorization', `Bearer ${userToken}`)
        .send({ dayId: day2Id, placeId: richPlaceId, startTime: '10:00' })
        .expect(201);
      expect(auto.body.data).toMatchObject({
        type: ItineraryItemType.PLACE,
        name: 'E2E Fort Aguada',
        latitude: 15.4925,
        longitude: 73.7737,
        durationMinutes: 90,
        endTime: '11:30',
        order: 1,
      });
      expect(auto.body.data.warnings).toEqual([]);

      // Overlaps the fort visit and ends after it closes at 12:00.
      const late = await request(app.getHttpServer())
        .post(`/api/v1/trips/${tripId}/itinerary/items`)
        .set('Authorization', `Bearer ${userToken}`)
        .send({ dayId: day2Id, placeId: richPlaceId, startTime: '11:00', endTime: '13:00' })
        .expect(201);
      const codes = late.body.data.warnings.map((w: any) => w.code);
      expect(codes).toEqual(expect.arrayContaining(['TIME_OVERLAP', 'OUTSIDE_HOURS']));

      const closed = await request(app.getHttpServer())
        .post(`/api/v1/trips/${tripId}/itinerary/items`)
        .set('Authorization', `Bearer ${userToken}`)
        .send({ dayId: day2Id, placeId: closedPlaceId, startTime: '14:00', order: 1 })
        .expect(201);
      expect(closed.body.data.order).toBe(1);
      expect(closed.body.data.warnings[0]).toMatchObject({ code: 'PLACE_CLOSED', itemId: closed.body.data.id });

      const badTime = await request(app.getHttpServer())
        .post(`/api/v1/trips/${tripId}/itinerary/items`)
        .set('Authorization', `Bearer ${userToken}`)
        .send({ dayId: day2Id, name: 'Nap', startTime: '15:00', endTime: '14:00' })
        .expect(400);
      expect(badTime.body.error.details).toEqual([{ field: 'endTime', message: 'endTime must be later than startTime' }]);

      const noName = await request(app.getHttpServer())
        .post(`/api/v1/trips/${tripId}/itinerary/items`)
        .set('Authorization', `Bearer ${userToken}`)
        .send({ dayId: day2Id })
        .expect(400);
      expect(noName.body.error.details[0].field).toBe('name');

      const itin = await request(app.getHttpServer())
        .get(`/api/v1/trips/${tripId}/itinerary`)
        .set('Authorization', `Bearer ${userToken}`)
        .expect(200);
      expect(itin.body.data.warnings.length).toBeGreaterThanOrEqual(3);
      const day2 = itin.body.data.days.find((d: any) => d.id === day2Id);
      expect(day2.items.map((i: any) => i.order)).toEqual([1, 2, 3]);
    });

    it('Itinerary: move items between days (PUT and PATCH moves) and duplicate', async () => {
      // PUT: move item1 (day 1) to day 2, position 1
      const moved = await request(app.getHttpServer())
        .put(`/api/v1/trips/${tripId}/itinerary/items/${item1Id}`)
        .set('Authorization', `Bearer ${userToken}`)
        .send({ dayId: day2Id, order: 1 })
        .expect(200);
      expect(moved.body.data).toMatchObject({ dayId: day2Id, order: 1 });

      // PATCH moves: send it back to day 1 at the end
      const re = await request(app.getHttpServer())
        .patch(`/api/v1/trips/${tripId}/itinerary/reorder`)
        .set('Authorization', `Bearer ${userToken}`)
        .send({ moves: [{ itemId: item1Id, dayId, order: 5 }] })
        .expect(200);
      const d1 = re.body.data.days.find((d: any) => d.id === dayId);
      const d2 = re.body.data.days.find((d: any) => d.id === day2Id);
      expect(d1.items.map((i: any) => i.id)).toEqual([item2Id, item1Id]);
      expect(d2.items.map((i: any) => i.order)).toEqual([1, 2, 3]);

      const badMove = await request(app.getHttpServer())
        .patch(`/api/v1/trips/${tripId}/itinerary/reorder`)
        .set('Authorization', `Bearer ${userToken}`)
        .send({ moves: [{ itemId: 'nope', dayId, order: 1 }] })
        .expect(400);
      expect(badMove.body.error.details[0].field).toBe('moves.0.itemId');

      const dupItem = await request(app.getHttpServer())
        .post(`/api/v1/trips/${tripId}/itinerary/items/${item2Id}/duplicate`)
        .set('Authorization', `Bearer ${userToken}`)
        .expect(201);
      expect(dupItem.body.data).toMatchObject({ dayId, name: 'Lunch Shack', order: 2 });

      const dupDay = await request(app.getHttpServer())
        .post(`/api/v1/trips/${tripId}/itinerary/days/${dayId}/duplicate`)
        .set('Authorization', `Bearer ${userToken}`)
        .expect(201);
      expect(dupDay.body.data.dayNumber).toBe(2);
      expect(dupDay.body.data.items.length).toBe(3);
      day3Id = dupDay.body.data.id;

      const itin = await request(app.getHttpServer())
        .get(`/api/v1/trips/${tripId}/itinerary`)
        .set('Authorization', `Bearer ${userToken}`)
        .expect(200);
      expect(itin.body.data.days.map((d: any) => [d.id, d.dayNumber])).toEqual([
        [dayId, 1],
        [day3Id, 2],
        [day2Id, 3],
      ]);
    });

    it('Itinerary: deleting a day renumbers the later days', async () => {
      const res = await request(app.getHttpServer())
        .delete(`/api/v1/trips/${tripId}/itinerary/days/${day3Id}`)
        .set('Authorization', `Bearer ${userToken}`)
        .expect(200);
      expect(res.body.data.days).toEqual([
        { id: dayId, dayNumber: 1 },
        { id: day2Id, dayNumber: 2 },
      ]);
    });

    it('Itinerary share link: public read-only view, then revoke', async () => {
      await request(app.getHttpServer())
        .get(`/api/v1/trips/${tripId}/itinerary/share`)
        .set('Authorization', `Bearer ${friendToken}`) // friend is EDITOR
        .expect(200);
      const share = await request(app.getHttpServer())
        .get(`/api/v1/trips/${tripId}/itinerary/share`)
        .set('Authorization', `Bearer ${userToken}`)
        .expect(200);
      const { token, url } = share.body.data;
      expect(url).toContain(`/api/v1/shared/itineraries/${token}`);

      const trip = await request(app.getHttpServer())
        .get(`/api/v1/trips/${tripId}`)
        .set('Authorization', `Bearer ${userToken}`)
        .expect(200);
      expect(trip.body.data.shareToken).toBeUndefined();

      const pub = await request(app.getHttpServer())
        .get(`/api/v1/shared/itineraries/${token}`)
        .expect(200);
      expect(pub.body.data.trip.name).toBe('E2E Goa Trip');
      expect(pub.body.data.trip.destination.name).toBe('E2E Goa');
      expect(pub.body.data.days.length).toBe(2);
      expect(pub.body.data.members).toBeUndefined();

      await request(app.getHttpServer())
        .delete(`/api/v1/trips/${tripId}/itinerary/share`)
        .set('Authorization', `Bearer ${userToken}`)
        .expect(200);
      await request(app.getHttpServer()).get(`/api/v1/shared/itineraries/${token}`).expect(404);
    });

    it('Place reports: login required, validation, duplicate and admin review', async () => {
      const url = `/api/v1/places/${richPlaceId}/reports`;
      await request(app.getHttpServer()).post(url).send({ type: 'WRONG_HOURS' }).expect(401);

      const other = await request(app.getHttpServer())
        .post(url)
        .set('Authorization', `Bearer ${userToken}`)
        .send({ type: 'OTHER' })
        .expect(400);
      expect(other.body.error.details[0].field).toBe('message');

      await request(app.getHttpServer())
        .post(url)
        .set('Authorization', `Bearer ${userToken}`)
        .send({ type: 'BAD_TYPE' })
        .expect(400);

      const ok = await request(app.getHttpServer())
        .post(url)
        .set('Authorization', `Bearer ${userToken}`)
        .send({ type: 'WRONG_HOURS', message: 'Opens at 9 now' })
        .expect(201);
      expect(ok.body.data.status).toBe('OPEN');

      await request(app.getHttpServer())
        .post(url)
        .set('Authorization', `Bearer ${userToken}`)
        .send({ type: 'WRONG_HOURS', message: 'again' })
        .expect(409);

      await request(app.getHttpServer())
        .get('/api/v1/admin/place-reports')
        .set('Authorization', `Bearer ${userToken}`)
        .expect(403);
      const list = await request(app.getHttpServer())
        .get(`/api/v1/admin/place-reports?placeId=${richPlaceId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);
      expect(list.body.data[0]).toMatchObject({ id: ok.body.data.id, placeName: 'E2E Fort Aguada' });

      const resolved = await request(app.getHttpServer())
        .patch(`/api/v1/admin/place-reports/${ok.body.data.id}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ status: 'RESOLVED', adminNote: 'Hours updated' })
        .expect(200);
      expect(resolved.body.data.status).toBe('RESOLVED');
    });

    it('Inactive places return 404', async () => {
      await request(app.getHttpServer())
        .delete(`/api/v1/admin/places/${closedPlaceId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);
      await request(app.getHttpServer()).get(`/api/v1/places/${closedPlaceId}`).expect(404);
    });
  });

  describe('7. Workflow, roles & audit log (C3)', () => {
    let draftId = '';

    beforeAll(async () => {
      await request(app.getHttpServer())
        .post('/api/v1/auth/register')
        .send({ displayName: 'E2E Editor', email: editorEmail, password })
        .expect(201);
      const admin = await request(app.getHttpServer())
        .get('/api/v1/admin/users?limit=100')
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);
      const editor = admin.body.data.find((u: any) => u.email === editorEmail);
      await request(app.getHttpServer())
        .patch(`/api/v1/admin/users/${editor.id}/role`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ role: UserRole.EDITOR })
        .expect(200);
      const login = await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({ email: editorEmail, password })
        .expect(200);
      editorToken = login.body.data.accessToken;
    });

    it('Editor creates a place; it starts as a hidden DRAFT', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/v1/admin/places')
        .set('Authorization', `Bearer ${editorToken}`)
        .send({
          destinationId,
          name: 'E2E Draft Cafe',
          slug: `e2e-baga-${runId}-draft`,
          category: PlaceCategory.CAFE,
          latitude: 15.51,
          longitude: 73.76,
        })
        .expect(201);
      draftId = res.body.data.id;
      secondPlaceId = draftId;
      expect(res.body.data.publishState).toBe('DRAFT');

      await request(app.getHttpServer()).get(`/api/v1/places/${draftId}`).expect(404);
      const list = await request(app.getHttpServer())
        .get(`/api/v1/destinations/${destinationId}/places`)
        .expect(200);
      expect(list.body.data.map((p: any) => p.id)).not.toContain(draftId);
      // Workflow fields never leak into the public API.
      const pub = await request(app.getHttpServer()).get(`/api/v1/places/${placeId}`).expect(200);
      expect(pub.body.data.publishState).toBeUndefined();
      expect(pub.body.data.createdBy).toBeUndefined();

      const admin = await request(app.getHttpServer())
        .get(`/api/v1/admin/places?publishState=DRAFT&q=E2E Draft Cafe`)
        .set('Authorization', `Bearer ${editorToken}`)
        .expect(200);
      expect(admin.body.data.map((p: any) => p.id)).toEqual([draftId]);
    });

    it('Editor can submit but not publish, delete or reach admin-only screens', async () => {
      const auth = (r: request.Test) => r.set('Authorization', `Bearer ${editorToken}`);
      await auth(request(app.getHttpServer()).post(`/api/v1/admin/places/${draftId}/publish`)).expect(403);
      await auth(request(app.getHttpServer()).delete(`/api/v1/admin/places/${draftId}`)).expect(403);
      await auth(request(app.getHttpServer()).get('/api/v1/admin/users')).expect(403);
      await auth(request(app.getHttpServer()).get('/api/v1/admin/audit-logs')).expect(403);
      await auth(request(app.getHttpServer()).put(`/api/v1/admin/places/${draftId}`))
        .send({ status: 'INACTIVE' })
        .expect(403);
      await auth(request(app.getHttpServer()).get('/api/v1/admin/place-reports')).expect(200);

      const submitted = await auth(
        request(app.getHttpServer()).post(`/api/v1/admin/places/${draftId}/submit`),
      ).expect(201);
      expect(submitted.body.data.publishState).toBe('IN_REVIEW');
      // Submitting twice is a conflict.
      await auth(request(app.getHttpServer()).post(`/api/v1/admin/places/${draftId}/submit`)).expect(409);
    });

    it('Admin sends back with a note, then publishes; the app sees it', async () => {
      const rejected = await request(app.getHttpServer())
        .post(`/api/v1/admin/places/${draftId}/reject`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ note: 'Add opening hours' })
        .expect(201);
      expect(rejected.body.data).toMatchObject({ publishState: 'DRAFT', reviewNote: 'Add opening hours' });

      const published = await publishPlace(draftId);
      expect(published.body.data.publishState).toBe('PUBLISHED');
      expect(published.body.data.reviewNote).toBeUndefined();
      await request(app.getHttpServer()).get(`/api/v1/places/${draftId}`).expect(200);

      const bulk = await request(app.getHttpServer())
        .post('/api/v1/admin/places/bulk-publish')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ ids: [draftId, placeId], action: 'unpublish' })
        .expect(201);
      expect(bulk.body.data).toMatchObject({ matched: 2, changed: 2, publishState: 'DRAFT' });
      await request(app.getHttpServer()).get(`/api/v1/places/${placeId}`).expect(404);
      await request(app.getHttpServer())
        .post('/api/v1/admin/places/bulk-publish')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ ids: [draftId, placeId], action: 'publish' })
        .expect(201);
      await request(app.getHttpServer()).get(`/api/v1/places/${placeId}`).expect(200);
    });

    it('Audit log records who changed which fields', async () => {
      await request(app.getHttpServer())
        .put(`/api/v1/admin/places/${draftId}`)
        .set('Authorization', `Bearer ${editorToken}`)
        .send({ name: 'E2E Draft Cafe Renamed', rating: 4.1 })
        .expect(200);

      const history = await request(app.getHttpServer())
        .get(`/api/v1/admin/places/${draftId}/history`)
        .set('Authorization', `Bearer ${editorToken}`)
        .expect(200);
      const actions = history.body.data.map((l: any) => l.action);
      expect(actions).toEqual(
        expect.arrayContaining(['PLACE_CREATED', 'PLACE_SUBMITTED', 'PLACE_REJECTED', 'PLACE_PUBLISHED', 'PLACE_UPDATED']),
      );
      const update = history.body.data.find((l: any) => l.action === 'PLACE_UPDATED');
      expect(update.actorEmail).toBe(editorEmail);
      expect(update.actorRole).toBe('EDITOR');
      expect(update.targetLabel).toBe('E2E Draft Cafe Renamed');
      expect(update.changes).toEqual(
        expect.arrayContaining([
          { field: 'name', from: 'E2E Draft Cafe', to: 'E2E Draft Cafe Renamed' },
          { field: 'rating', from: null, to: 4.1 },
        ]),
      );

      const filtered = await request(app.getHttpServer())
        .get(`/api/v1/admin/audit-logs?targetType=PLACE&q=${encodeURIComponent(editorEmail)}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);
      expect(filtered.body.data.length).toBeGreaterThanOrEqual(2);
      expect(filtered.body.data.every((l: any) => l.targetType === 'PLACE')).toBe(true);
    });
  });

  describe('8. Master data: categories, tags & facilities (C4)', () => {
    const tagValue = `E2E_${runId}_STREET_FOOD`;
    let tagId = '';
    const admin = (r: request.Test) => r.set('Authorization', `Bearer ${adminToken}`);

    it('Built-in values are seeded and editors can read but not write', async () => {
      const list = await request(app.getHttpServer())
        .get('/api/v1/admin/master-data?kind=TAG&withUsage=true')
        .set('Authorization', `Bearer ${editorToken}`)
        .expect(200);
      const history = list.body.data.find((t: any) => t.value === 'HISTORY');
      expect(history).toMatchObject({ kind: 'TAG', label: 'History', active: true });
      expect(history.usageCount).toBeGreaterThanOrEqual(1);
      await request(app.getHttpServer())
        .post('/api/v1/admin/master-data')
        .set('Authorization', `Bearer ${editorToken}`)
        .send({ kind: 'TAG', label: 'Nope' })
        .expect(403);
    });

    it('Admin adds a tag with an icon; it feeds /meta/place-enums and places can use it', async () => {
      const created = await admin(request(app.getHttpServer()).post('/api/v1/admin/master-data'))
        .send({ kind: 'TAG', value: tagValue, label: 'Street food', icon: '🍢' })
        .expect(201);
      tagId = created.body.data.id;
      expect(created.body.data).toMatchObject({ value: tagValue, active: true });
      await admin(request(app.getHttpServer()).post('/api/v1/admin/master-data'))
        .send({ kind: 'TAG', value: tagValue, label: 'Again' })
        .expect(409);

      const meta = await request(app.getHttpServer()).get('/api/v1/meta/place-enums').expect(200);
      expect(meta.body.data.tags).toContainEqual({ value: tagValue, label: 'Street food', icon: '🍢' });

      await admin(request(app.getHttpServer()).put(`/api/v1/admin/places/${placeId}`))
        .send({ tags: [tagValue] })
        .expect(200);
      const filtered = await request(app.getHttpServer())
        .get(`/api/v1/destinations/${destinationId}/places?tags=${tagValue}`)
        .expect(200);
      expect(filtered.body.data.map((p: any) => p.id)).toEqual([placeId]);
    });

    it('A turned-off tag is hidden from the app and rejected for new use, but existing places keep it', async () => {
      await admin(request(app.getHttpServer()).put(`/api/v1/admin/master-data/${tagId}`))
        .send({ active: false, label: 'Street food stalls' })
        .expect(200);
      const meta = await request(app.getHttpServer()).get('/api/v1/meta/place-enums').expect(200);
      expect(meta.body.data.tags.map((t: any) => t.value)).not.toContain(tagValue);

      // The place that already has it can still be saved with it.
      await admin(request(app.getHttpServer()).put(`/api/v1/admin/places/${placeId}`))
        .send({ tags: [tagValue, 'BEACH'] })
        .expect(200);
      // Another place can't start using it.
      const res = await admin(request(app.getHttpServer()).put(`/api/v1/admin/places/${richPlaceIdForMaster()}`))
        .send({ tags: [tagValue] })
        .expect(400);
      expect(res.body.error.details[0]).toMatchObject({ field: 'tags' });
      expect(res.body.error.details[0].message).toContain('turned off');

      // In use, so it can't be deleted.
      await admin(request(app.getHttpServer()).delete(`/api/v1/admin/master-data/${tagId}`)).expect(409);
      await admin(request(app.getHttpServer()).put(`/api/v1/admin/places/${placeId}`))
        .send({ tags: ['BEACH'] })
        .expect(200);
      await admin(request(app.getHttpServer()).delete(`/api/v1/admin/master-data/${tagId}`)).expect(200);

      const audit = await admin(
        request(app.getHttpServer()).get(`/api/v1/admin/audit-logs?targetType=MASTER_DATA&targetId=${tagId}`),
      ).expect(200);
      expect(audit.body.data.map((l: any) => l.action)).toEqual([
        'MASTER_DATA_DELETED',
        'MASTER_DATA_UPDATED',
        'MASTER_DATA_CREATED',
      ]);
    });

    it('Unknown categories are rejected with the allowed list', async () => {
      const res = await admin(request(app.getHttpServer()).post('/api/v1/admin/places'))
        .send({
          destinationId,
          name: 'E2E Unknown Category',
          slug: `e2e-baga-${runId}-unknown`,
          category: 'SPACEPORT',
          latitude: 15,
          longitude: 74,
        })
        .expect(400);
      expect(res.body.error.details[0].field).toBe('category');
      expect(res.body.error.details[0].message).toContain('MUSEUM');
    });
  });

  describe('9. Place editor: uploads and stricter contact checks (C1)', () => {
    /** A PNG header that claims the given size (enough for the type and size checks). */
    const png = (w: number, h: number) => {
      const b = Buffer.alloc(64);
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
      b.writeUInt32BE(13, 8);
      b.write('IHDR', 12, 'ascii');
      b.writeUInt32BE(w, 16);
      b.writeUInt32BE(h, 20);
      return b;
    };

    it('Editors upload photos; type and size are checked from the bytes; the image is served publicly', async () => {
      const up = await request(app.getHttpServer())
        .post('/api/v1/admin/media')
        .set('Authorization', `Bearer ${editorToken}`)
        .attach('file', png(1200, 800), { filename: `e2e-${runId}-ok.png`, contentType: 'image/png' })
        .expect(201);
      expect(up.body.data).toMatchObject({ width: 1200, height: 800, contentType: 'image/png' });
      expect(up.body.data.url).toMatch(/\/api\/v1\/media\/[\w-]+\.png$/);

      const path = new URL(up.body.data.url).pathname;
      const img = await request(app.getHttpServer()).get(path).expect(200);
      expect(img.headers['content-type']).toBe('image/png');
      expect(img.headers['cache-control']).toContain('immutable');

      const small = await request(app.getHttpServer())
        .post('/api/v1/admin/media')
        .set('Authorization', `Bearer ${editorToken}`)
        .attach('file', png(300, 200), { filename: `e2e-${runId}-small.png`, contentType: 'image/png' })
        .expect(400);
      expect(small.body.message).toContain('at least 600x400');

      await request(app.getHttpServer())
        .post('/api/v1/admin/media')
        .set('Authorization', `Bearer ${editorToken}`)
        .attach('file', Buffer.from('not really an image, just text pretending'), {
          filename: `e2e-${runId}-fake.jpg`,
          contentType: 'image/jpeg',
        })
        .expect(400);
      await request(app.getHttpServer())
        .post('/api/v1/admin/media')
        .set('Authorization', `Bearer ${userToken}`)
        .attach('file', png(1200, 800), { filename: `e2e-${runId}-user.png`, contentType: 'image/png' })
        .expect(403);
    });

    it('Photos need a credit; phone must be international; links must be https', async () => {
      const put = (body: any) =>
        request(app.getHttpServer())
          .put(`/api/v1/admin/places/${secondPlaceId}`)
          .set('Authorization', `Bearer ${editorToken}`)
          .send(body);
      const noCredit = await put({ media: [{ url: 'https://img.test/c.jpg' }] }).expect(400);
      expect(JSON.stringify(noCredit.body)).toContain('credit');
      const phone = await put({ contactInfo: { phone: '562 222 6431' } }).expect(400);
      expect(JSON.stringify(phone.body)).toContain('international format');
      const http = await put({ contactInfo: { website: 'http://insecure.test' }, bookingUrl: 'http://tickets.test' }).expect(400);
      expect(JSON.stringify(http.body)).toContain('https');

      const ok = await put({
        media: [{ url: 'https://img.test/c.jpg', credit: 'CC BY 4.0 Jane', isCover: true }],
        contactInfo: { phone: '+1 (415) 555-0100', website: 'https://cafe.test' },
        bookingUrl: 'https://tickets.cafe.test/book',
        openingHours: {
          weekly: [
            { day: 'MON', periods: [{ open: '08:00', close: '12:00' }, { open: '16:00', close: '23:30' }] },
            { day: 'TUE', closed: true },
          ],
          specialDays: [{ date: '2027-01-26', closed: true, note: 'Republic Day' }],
          note: 'Kitchen closes 30 min early',
        },
        address: null,
      }).expect(200);
      expect(ok.body.data.contactInfo).toEqual({ phone: '+1 (415) 555-0100', website: 'https://cafe.test' });
      expect(ok.body.data.openingHours.weekly[0].periods).toHaveLength(2);
      expect(ok.body.data.openingHours.specialDays[0]).toMatchObject({ date: '2027-01-26', closed: true });
    });
  });

  describe('10. Data quality, verification, export and bulk import (C2)', () => {
    const admin = () => ({ Authorization: `Bearer ${adminToken}` });
    const csv = (lines: string[]) => Buffer.from(lines.join('\n'), 'utf8');
    const importCsv = (entity: string, lines: string[], qs = '') =>
      request(app.getHttpServer())
        .post(`/api/v1/admin/import/${entity}${qs}`)
        .set(admin())
        .attach('file', csv(lines), { filename: `e2e-${runId}-${entity}.csv`, contentType: 'text/csv' });

    it('Each place has a completeness score; quality filters match the summary counts', async () => {
      const list = await request(app.getHttpServer())
        .get(`/api/v1/admin/places?destinationId=${destinationId}&limit=100`)
        .set(admin())
        .expect(200);
      const rich = list.body.data.find((p: any) => p.id === secondPlaceId);
      expect(rich.completeness).toMatchObject({ total: 9 });
      expect(rich.completeness.missing).not.toContain('hours'); // hours were set in section 9
      expect(rich.completeness.missing).not.toContain('contact');
      expect(rich.completeness.score).toBe(9 - rich.completeness.missing.length);

      const summary = await request(app.getHttpServer())
        .get(`/api/v1/admin/places/quality?destinationId=${destinationId}`)
        .set(admin())
        .expect(200);
      expect(summary.body.data.total).toBe(list.body.meta.total);
      for (const section of ['hours', 'price', 'photos']) {
        const filtered = await request(app.getHttpServer())
          .get(`/api/v1/admin/places?destinationId=${destinationId}&missing=${section}&limit=100`)
          .set(admin())
          .expect(200);
        expect(filtered.body.meta.total).toBe(summary.body.data.missing[section]);
        filtered.body.data.forEach((p: any) => expect(p.completeness.missing).toContain(section));
      }
      const both = await request(app.getHttpServer())
        .get(`/api/v1/admin/places?destinationId=${destinationId}&missing=hours,price&limit=100`)
        .set(admin())
        .expect(200);
      both.body.data.forEach((p: any) => expect(p.completeness.missing).toEqual(expect.arrayContaining(['hours', 'price'])));
      await request(app.getHttpServer()).get('/api/v1/admin/places?missing=nonsense').set(admin()).expect(400);
      // Admin-only fields never reach the public API.
      const pub = await request(app.getHttpServer()).get(`/api/v1/places/${placeId}`).expect(200);
      expect(pub.body.data.completeness).toBeUndefined();
      expect(pub.body.data.lastVerifiedBy).toBeUndefined();
    });

    it('"Mark as verified" sets lastVerifiedAt, clears the stale flag and is audited', async () => {
      const unverifiedBefore = await request(app.getHttpServer())
        .get(`/api/v1/admin/places?destinationId=${destinationId}&unverified=true&limit=100`)
        .set(admin())
        .expect(200);
      expect(unverifiedBefore.body.data.map((p: any) => p.id)).toContain(secondPlaceId);

      const res = await request(app.getHttpServer())
        .post(`/api/v1/admin/places/${secondPlaceId}/verify`)
        .set('Authorization', `Bearer ${editorToken}`)
        .expect(201);
      expect(new Date(res.body.data.lastVerifiedAt).getTime()).toBeGreaterThan(Date.now() - 60_000);
      expect(res.body.data.verificationStale).toBe(false);

      const unverifiedAfter = await request(app.getHttpServer())
        .get(`/api/v1/admin/places?destinationId=${destinationId}&unverified=true&limit=100`)
        .set(admin())
        .expect(200);
      expect(unverifiedAfter.body.data.map((p: any) => p.id)).not.toContain(secondPlaceId);

      // Verified more than 6 months ago counts as stale again.
      await connection
        .collection('places')
        .updateOne({ _id: placeId as any }, { $set: { lastVerifiedAt: new Date(Date.now() - 200 * 86_400_000) } });
      const stale = await request(app.getHttpServer()).get(`/api/v1/admin/places/${placeId}`).set(admin()).expect(200);
      expect(stale.body.data.verificationStale).toBe(true);

      const bulk = await request(app.getHttpServer())
        .post('/api/v1/admin/places/bulk-verify')
        .set(admin())
        .send({ ids: [placeId, secondPlaceId] })
        .expect(201);
      expect(bulk.body.data.verified).toBe(2);
      await request(app.getHttpServer())
        .post(`/api/v1/admin/places/${placeId}/verify`)
        .set('Authorization', `Bearer ${userToken}`)
        .expect(403);

      const history = await request(app.getHttpServer())
        .get(`/api/v1/admin/places/${secondPlaceId}/history`)
        .set(admin())
        .expect(200);
      expect(history.body.data.map((l: any) => l.action)).toContain('PLACE_VERIFIED');
    });

    it('Exports places, hours and prices in the import format (Admin only)', async () => {
      const hours = await request(app.getHttpServer())
        .get(`/api/v1/admin/export/hours?format=csv&destinationId=${destinationId}`)
        .set(admin())
        .expect(200);
      expect(hours.headers['content-type']).toContain('text/csv');
      expect(hours.headers['content-disposition']).toMatch(/routedeck-hours-.*\.csv/);
      const text = hours.text.replace(/^\uFEFF/, '');
      const [header, ...lines] = text.trim().split(/\r?\n/);
      expect(header.split(',')).toEqual(['placeSlug', 'day', 'date', 'closed', 'open', 'close', 'note', 'timezone', 'hoursNote', 'placeName']);
      const mine = lines.filter((l) => l.startsWith(`e2e-baga-${runId}-draft,`));
      expect(mine).toHaveLength(4); // MON x2, TUE closed, 2027-01-26 closed
      expect(mine.join('\n')).toContain('16:00');

      const places = await request(app.getHttpServer())
        .get(`/api/v1/admin/export/places?destinationId=${destinationId}`)
        .set(admin())
        .buffer(true)
        .parse((res, cb) => {
          const chunks: Buffer[] = [];
          res.on('data', (c: Buffer) => chunks.push(c));
          res.on('end', () => cb(null, Buffer.concat(chunks)));
        })
        .expect(200);
      expect(places.headers['content-type']).toContain('spreadsheetml');
      expect((places.body as Buffer).subarray(0, 2).toString()).toBe('PK'); // a real .xlsx (zip)

      await request(app.getHttpServer()).get('/api/v1/admin/export/prices').set('Authorization', `Bearer ${editorToken}`).expect(403);
      await request(app.getHttpServer()).get('/api/v1/admin/export/users').set(admin()).expect(404);
    });

    it('Places import can update existing places; hours and prices import replace those sections', async () => {
      const slug = `e2e-baga-${runId}-draft`;
      const skip = await importCsv('places', ['slug,shortDescription', `${slug},Updated by import`]).expect(201);
      expect(skip.body.data.rows[0].status).not.toBe('updated');

      const dry = await importCsv('places', ['slug,shortDescription', `${slug},Updated by import`], '?mode=update&dryRun=true').expect(201);
      expect(dry.body.data.rows[0]).toMatchObject({ status: 'valid' });
      const upd = await importCsv('places', ['slug,shortDescription', `${slug},Updated by import`], '?mode=update').expect(201);
      expect(upd.body.data).toMatchObject({ updated: 1, failed: 0 });
      let place = await request(app.getHttpServer()).get(`/api/v1/admin/places/${secondPlaceId}`).set(admin()).expect(200);
      expect(place.body.data.shortDescription).toBe('Updated by import');
      expect(place.body.data.contactInfo.phone).toBe('+1 (415) 555-0100'); // empty cells leave fields alone

      const hours = await importCsv('hours', [
        'placeSlug,day,date,closed,open,close,note,timezone,hoursNote',
        `${slug},wed,,,10:00,14:00,,Asia/Kolkata,Imported hours`,
        `${slug},WED,,,17:00,22:00,,,`,
        `${slug},SUN,,true,,,,,`,
        `${slug},,2027-08-15,true,,,Independence Day,,`,
        `${slug},XYZ,,,10:00,11:00,,,`,
        'no-such-place,MON,,,10:00,11:00,,,',
      ]).expect(201);
      // One bad row fails the whole place, so its hours are left as they were.
      expect(hours.body.data.updated).toBe(0);
      expect(hours.body.data.failed).toBeGreaterThan(0);
      expect(JSON.stringify(hours.body.data.rows)).toContain('no-such-place');

      const hoursOk = await importCsv('hours', [
        'placeSlug,day,date,closed,open,close,note,timezone,hoursNote',
        `${slug},wed,,,10:00,14:00,,Asia/Kolkata,Imported hours`,
        `${slug},WED,,,17:00,22:00,,,`,
        `${slug},SUN,,true,,,,,`,
        `${slug},,2027-08-15,true,,,Independence Day,,`,
      ]).expect(201);
      expect(hoursOk.body.data).toMatchObject({ updated: 4, failed: 0 });

      const prices = await importCsv('prices', [
        'placeSlug,isFree,label,amount,currency,feeNote',
        `${slug},false,Adult,250,,Cash only`,
        `${slug},,Child,100,INR,`,
      ]).expect(201);
      expect(prices.body.data).toMatchObject({ failed: 0 });

      place = await request(app.getHttpServer()).get(`/api/v1/admin/places/${secondPlaceId}`).set(admin()).expect(200);
      const oh = place.body.data.openingHours;
      expect(oh.weekly).toEqual([
        { day: 'WED', periods: [{ open: '10:00', close: '14:00' }, { open: '17:00', close: '22:00' }] },
        expect.objectContaining({ day: 'SUN', closed: true }),
      ]);
      expect(oh.specialDays).toEqual([expect.objectContaining({ date: '2027-08-15', closed: true, note: 'Independence Day' })]);
      expect(oh).toMatchObject({ timezone: 'Asia/Kolkata', note: 'Imported hours' });
      expect(place.body.data.entryFee).toMatchObject({ isFree: false, note: 'Cash only' });
      expect(place.body.data.entryFee.prices).toEqual([
        expect.objectContaining({ label: 'Adult', amount: 250 }),
        expect.objectContaining({ label: 'Child', amount: 100, currency: 'INR' }),
      ]);
      expect(place.body.data.entryFee.prices[0].currency).toMatch(/^[A-Z]{3}$/);

      const history = await request(app.getHttpServer())
        .get(`/api/v1/admin/places/${secondPlaceId}/history`)
        .set(admin())
        .expect(200);
      expect(JSON.stringify(history.body.data)).toContain('openingHours');
    });
  });

  describe('11. User reports queue (C5)', () => {
    it('Editors see counts by type, filter the queue, resolve and reopen; each step is audited on the place', async () => {
      const summary = () =>
        request(app.getHttpServer())
          .get('/api/v1/admin/place-reports/summary')
          .set('Authorization', `Bearer ${editorToken}`)
          .expect(200)
          .then((r) => r.body.data);
      const before = await summary();
      expect(Object.keys(before.byType)).toEqual(['WRONG_HOURS', 'WRONG_PRICE', 'CLOSED', 'WRONG_LOCATION', 'OTHER']);

      const created = await request(app.getHttpServer())
        .post(`/api/v1/places/${placeId}/reports`)
        .set('Authorization', `Bearer ${friendToken}`)
        .send({ type: 'WRONG_PRICE', message: 'Entry is 50 now' })
        .expect(201);
      const reportId = created.body.data.id;
      const after = await summary();
      expect(after.byType.WRONG_PRICE).toBe(before.byType.WRONG_PRICE + 1);
      expect(after.byStatus.OPEN).toBe(before.byStatus.OPEN + 1);

      const list = await request(app.getHttpServer())
        .get('/api/v1/admin/place-reports?status=OPEN&type=WRONG_PRICE')
        .set('Authorization', `Bearer ${editorToken}`)
        .expect(200);
      const row = list.body.data.find((r: any) => r.id === reportId);
      expect(row).toMatchObject({ placeId, placeSlug: `e2e-baga-${runId}`, reporterEmail: friendEmail, status: 'OPEN' });
      list.body.data.forEach((r: any) => expect(r.type).toBe('WRONG_PRICE'));

      const resolved = await request(app.getHttpServer())
        .patch(`/api/v1/admin/place-reports/${reportId}`)
        .set('Authorization', `Bearer ${editorToken}`)
        .send({ status: 'RESOLVED', adminNote: 'Price updated' })
        .expect(200);
      expect(resolved.body.data).toMatchObject({ status: 'RESOLVED', adminNote: 'Price updated' });
      expect(resolved.body.data.resolvedBy).toBeTruthy();

      const closedList = await request(app.getHttpServer())
        .get('/api/v1/admin/place-reports?status=RESOLVED')
        .set('Authorization', `Bearer ${editorToken}`)
        .expect(200);
      expect(closedList.body.data.find((r: any) => r.id === reportId).resolvedByEmail).toBe(editorEmail);

      const reopened = await request(app.getHttpServer())
        .patch(`/api/v1/admin/place-reports/${reportId}`)
        .set('Authorization', `Bearer ${editorToken}`)
        .send({ status: 'OPEN' })
        .expect(200);
      expect(reopened.body.data).toMatchObject({ status: 'OPEN', resolvedAt: null, resolvedBy: null });
      await request(app.getHttpServer())
        .patch(`/api/v1/admin/place-reports/${reportId}`)
        .set('Authorization', `Bearer ${editorToken}`)
        .send({ status: 'DISMISSED' })
        .expect(200);

      const history = await request(app.getHttpServer())
        .get(`/api/v1/admin/places/${placeId}/history`)
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);
      const actions = history.body.data.map((l: any) => l.action);
      expect(actions).toEqual(expect.arrayContaining(['PLACE_REPORT_RESOLVED', 'PLACE_REPORT_REOPENED', 'PLACE_REPORT_DISMISSED']));

      await request(app.getHttpServer())
        .get('/api/v1/admin/place-reports/summary')
        .set('Authorization', `Bearer ${userToken}`)
        .expect(403);
      await request(app.getHttpServer())
        .patch(`/api/v1/admin/place-reports/${reportId}`)
        .set('Authorization', `Bearer ${editorToken}`)
        .send({ status: 'FIXED' })
        .expect(400);
    });
  });

  describe('12. Fetch details for places (Geoapify + Wikipedia)', () => {
    const realFetch = global.fetch;
    const calls: string[] = [];
    const json = (body: any, status = 200) =>
      Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));

    beforeAll(() => {
      jest.spyOn(global, 'fetch').mockImplementation((input: any, init?: any) => {
        const url = String(input?.url || input);
        if (!/geoapify|wikipedia/.test(url)) return realFetch(input, init);
        calls.push(url);
        const u = new URL(url);
        if (u.pathname === '/v1/geocode/search') {
          return json({
            results: [
              { place_id: 'geo-1', name: 'City Palace', formatted: 'City Palace, Udaipur, Rajasthan, India', lat: 24.5764, lon: 73.6835, result_type: 'amenity', category: 'tourism.attraction' },
              { formatted: 'no place id', lat: 1, lon: 2 },
            ],
          });
        }
        if (u.pathname === '/v2/place-details') {
          return json({
            features: [
              {
                type: 'Feature',
                properties: {
                  feature_type: 'details',
                  place_id: 'geo-1',
                  name: 'City Palace',
                  formatted: 'City Palace Road, Udaipur 313001, India',
                  lat: 24.5764,
                  lon: 73.6835,
                  categories: ['tourism', 'tourism.sights', 'tourism.sights.castle'],
                  opening_hours: 'Mo-Su 09:30-17:30',
                  website: 'http://www.eternalmewar.in',
                  contact: { phone: '+91 294 241 9021;+91 294 000 0000' },
                  facilities: { wheelchair: true },
                  wiki_and_media: { wikipedia: 'en:City Palace, Udaipur' },
                  datasource: { raw: { osm_type: 'w', osm_id: 123, toilets: 'yes' } },
                },
              },
            ],
          });
        }
        if (u.hostname === 'en.wikipedia.org' && u.searchParams.get('titles')?.startsWith('File:')) {
          return json({
            query: {
              pages: [
                {
                  imageinfo: [
                    {
                      thumburl: 'https://upload.wikimedia.org/thumb/city-palace.jpg',
                      thumbwidth: 1600,
                      extmetadata: {
                        Artist: { value: '<a href="//commons">A. Photographer</a>' },
                        LicenseShortName: { value: 'CC BY-SA 4.0' },
                        ObjectName: { value: 'City Palace from Lake Pichola' },
                      },
                    },
                  ],
                },
              ],
            },
          });
        }
        if (u.hostname === 'en.wikipedia.org') {
          return json({
            query: {
              pages: [
                {
                  title: 'City Palace, Udaipur',
                  fullurl: 'https://en.wikipedia.org/wiki/City_Palace,_Udaipur',
                  description: 'palace complex in Udaipur, India',
                  extract: 'City Palace is a palace complex in Udaipur.',
                  pageimage: 'City_Palace.jpg',
                },
              ],
            },
          });
        }
        return json({}, 404);
      });
    });
    afterAll(() => jest.restoreAllMocks());

    it('Without a key the button says what to set; with one, editors search near the destination and get suggested fields', async () => {
      const editor = () => ({ Authorization: `Bearer ${editorToken}` });
      const lookup = app.get(PlaceLookupService);
      const missing = await request(app.getHttpServer())
        .get('/api/v1/admin/place-lookup/search?q=City%20Palace')
        .set(editor())
        .expect(503);
      expect(JSON.stringify(missing.body)).toContain('GEOAPIFY_API_KEY');
      expect(calls).toHaveLength(0);

      Object.defineProperty(lookup, 'apiKey', { get: () => 'test-key', configurable: true });
      lookup.clearCache();

      const search = await request(app.getHttpServer())
        .get(`/api/v1/admin/place-lookup/search?q=City%20Palace&destinationId=${destinationId}`)
        .set(editor())
        .expect(200);
      expect(search.body.data.results).toEqual([
        expect.objectContaining({ placeId: 'geo-1', name: 'City Palace', latitude: 24.5764, longitude: 73.6835 }),
      ]);
      const searchUrl = new URL(calls[0]);
      expect(searchUrl.searchParams.get('filter')).toMatch(/^circle:/);
      expect(searchUrl.searchParams.get('apiKey')).toBe('test-key');

      const details = await request(app.getHttpServer())
        .get('/api/v1/admin/place-lookup/details?placeId=geo-1')
        .set(editor())
        .expect(200);
      const d = details.body.data;
      expect(d.source).toMatchObject({ provider: 'geoapify', providerPlaceId: 'geo-1', osmId: 'w123' });
      expect(d.fields).toMatchObject({
        name: 'City Palace',
        category: 'HISTORICAL_PLACE',
        address: 'City Palace Road, Udaipur 313001, India',
        phone: '+91 294 241 9021',
        website: 'https://www.eternalmewar.in',
        shortDescription: 'Palace complex in Udaipur, India',
        description: 'City Palace is a palace complex in Udaipur.',
        facilities: ['WHEELCHAIR_ACCESS', 'RESTROOM'],
        media: [
          {
            url: 'https://upload.wikimedia.org/thumb/city-palace.jpg',
            caption: 'City Palace from Lake Pichola',
            credit: 'A. Photographer, CC BY-SA 4.0, via Wikimedia Commons',
          },
        ],
      });
      expect(d.fields.openingHours.weekly).toHaveLength(7);
      expect(d.wikipedia.url).toContain('wikipedia.org');
      expect(d.notes.join(' ')).toContain('https://');

      // Cached: a second lookup makes no new calls.
      const before = calls.length;
      await request(app.getHttpServer()).get('/api/v1/admin/place-lookup/details?placeId=geo-1').set(editor()).expect(200);
      expect(calls.length).toBe(before);

      // The suggested fields save as a place, with the source recorded.
      const saved = await request(app.getHttpServer())
        .post('/api/v1/admin/places')
        .set(editor())
        .send({
          destinationId,
          name: d.fields.name,
          slug: `e2e-fetched-${runId}`,
          category: d.fields.category,
          description: d.fields.description,
          shortDescription: d.fields.shortDescription,
          address: d.fields.address,
          latitude: d.fields.latitude,
          longitude: d.fields.longitude,
          media: d.fields.media.map((m: any) => ({ ...m, isCover: true, order: 1 })),
          openingHours: d.fields.openingHours,
          facilities: d.fields.facilities,
          contactInfo: { phone: d.fields.phone, website: d.fields.website },
          provider: d.source.provider,
          providerPlaceId: d.source.providerPlaceId,
        })
        .expect(201);
      expect(saved.body.data).toMatchObject({ provider: 'geoapify', providerPlaceId: 'geo-1' });
      await connection.collection('places').deleteOne({ slug: `e2e-fetched-${runId}` });

      await request(app.getHttpServer()).get('/api/v1/admin/place-lookup/search?q=City').set('Authorization', `Bearer ${userToken}`).expect(403);
      await request(app.getHttpServer()).get('/api/v1/admin/place-lookup/search?q=C').set(editor()).expect(400);
    });
  });

  describe('13. Quick add places to a destination', () => {
    const realFetch = global.fetch;
    const calls: string[] = [];
    const json = (body: any, status = 200) =>
      Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));
    const geo: Record<string, any> = {
      'qa-1': { name: `QA Fort ${runId}`, lat: 15.501, lon: 73.801, categories: ['tourism', 'tourism.sights', 'tourism.sights.fort'], wiki: 'en:QA Fort' },
      'qa-2': { name: `QA Spice Garden ${runId}`, lat: 15.502, lon: 73.802, categories: ['leisure', 'leisure.park'], phone: '0832 123456', website: 'http://spice.example' },
      'qa-3': { name: `QA Temple ${runId}`, lat: 15.503, lon: 73.803, categories: ['religion', 'religion.place_of_worship'] },
    };

    beforeAll(() => {
      jest.spyOn(global, 'fetch').mockImplementation((input: any, init?: any) => {
        const url = String(input?.url || input);
        if (!/geoapify|wikipedia/.test(url)) return realFetch(input, init);
        calls.push(url);
        const u = new URL(url);
        if (u.pathname === '/v2/places') {
          return json({
            type: 'FeatureCollection',
            features: [
              ...['qa-2', 'qa-1', 'qa-3'].map((id, i) => ({
                type: 'Feature',
                properties: {
                  place_id: id,
                  name: geo[id].name,
                  lat: geo[id].lat,
                  lon: geo[id].lon,
                  address_line2: 'Goa, India',
                  categories: geo[id].categories,
                  distance: 1000 * (i + 1),
                  datasource: { raw: geo[id].wiki ? { wikipedia: geo[id].wiki } : {} },
                },
              })),
              { type: 'Feature', properties: { place_id: 'qa-noname', lat: 15.5, lon: 73.8 } },
              { type: 'Feature', properties: { place_id: 'qa-dupe', name: geo['qa-1'].name, lat: 15.5, lon: 73.8 } },
            ],
          });
        }
        if (u.pathname === '/v2/place-details') {
          const id = u.searchParams.get('id') || '';
          const g = geo[id];
          if (!g) return json({}, 404);
          return json({
            features: [
              {
                properties: {
                  feature_type: 'details',
                  place_id: id,
                  name: g.name,
                  formatted: `${g.name}, Goa, India`,
                  lat: g.lat,
                  lon: g.lon,
                  categories: g.categories,
                  opening_hours: 'Mo-Su 09:00-18:00',
                  website: g.website,
                  contact: g.phone ? { phone: g.phone } : undefined,
                  wiki_and_media: g.wiki ? { wikipedia: g.wiki } : undefined,
                  datasource: { raw: {} },
                },
              },
            ],
          });
        }
        if (u.hostname === 'en.wikipedia.org' && u.searchParams.get('list') === 'geosearch') {
          return json({ query: { geosearch: [] } });
        }
        if (u.hostname === 'en.wikipedia.org') {
          return json({
            query: {
              pages: [
                {
                  title: 'QA Fort',
                  fullurl: 'https://en.wikipedia.org/wiki/QA_Fort',
                  description: 'fort in Goa',
                  extract: 'QA Fort is a fort in Goa.',
                  pageimage: 'QA_Fort.jpg',
                },
              ],
            },
          });
        }
        return json({}, 404);
      });
    });
    afterAll(async () => {
      jest.restoreAllMocks();
      await connection.collection('places').deleteMany({ name: { $regex: `${runId}$` } });
    });

    it('Suggests places around the destination, adds the picked ones as drafts without photos, and skips ones already added', async () => {
      const editor = () => ({ Authorization: `Bearer ${editorToken}` });
      const lookup = app.get(PlaceLookupService);
      Object.defineProperty(lookup, 'apiKey', { get: () => 'test-key', configurable: true });
      lookup.clearCache();

      // An existing place with the same name as qa-3.
      await request(app.getHttpServer())
        .post('/api/v1/admin/places')
        .set(editor())
        .send({ destinationId, name: geo['qa-3'].name, slug: `qa-temple-${runId}`, category: 'RELIGIOUS_PLACE', latitude: 15.5031, longitude: 73.8031 })
        .expect(201);

      const sug = await request(app.getHttpServer())
        .get(`/api/v1/admin/destinations/${destinationId}/place-suggestions?group=sights`)
        .set(editor())
        .expect(200);
      const placesUrl = new URL(calls.find((c) => c.includes('/v2/places'))!);
      expect(placesUrl.searchParams.get('categories')).toContain('tourism.sights');
      expect(placesUrl.searchParams.get('filter')).toMatch(/^circle:/);
      const results = sug.body.data.results;
      // Unnamed and duplicate names are dropped; well-known (Wikipedia) first.
      expect(results.map((r: any) => r.placeId)).toEqual(['qa-1', 'qa-2', 'qa-3']);
      expect(results[0]).toMatchObject({ wellKnown: true, category: 'HISTORICAL_PLACE', alreadyAdded: false });
      expect(results[2]).toMatchObject({ alreadyAdded: true });
      expect(results[2].existingId).toBeTruthy();

      const add = await request(app.getHttpServer())
        .post(`/api/v1/admin/destinations/${destinationId}/places/quick-add`)
        .set(editor())
        .send({ placeIds: ['qa-1', 'qa-2', 'qa-3', 'qa-missing'] })
        .expect(200);
      expect(add.body.data).toMatchObject({ added: 2, skipped: 1, failed: 1 });
      const [fort, garden, temple, missing] = add.body.data.results;
      expect(fort).toMatchObject({ status: 'added', name: geo['qa-1'].name });
      expect(fort.filled).toEqual(expect.arrayContaining(['description', 'hours']));
      expect(garden.status).toBe('added');
      expect(garden.notes.join(' ')).toContain('country code');
      expect(temple.status).toBe('skipped');
      expect(missing.status).toBe('failed');

      const saved = await request(app.getHttpServer()).get(`/api/v1/admin/places/${fort.id}`).set(editor()).expect(200);
      expect(saved.body.data).toMatchObject({
        publishState: 'DRAFT',
        category: 'HISTORICAL_PLACE',
        provider: 'geoapify',
        providerPlaceId: 'qa-1',
        description: 'QA Fort is a fort in Goa.',
        shortDescription: 'Fort in Goa',
      });
      expect(saved.body.data.media || []).toHaveLength(0);
      expect(saved.body.data.openingHours.weekly).toHaveLength(7);
      const gardenDoc = await request(app.getHttpServer()).get(`/api/v1/admin/places/${garden.id}`).set(editor()).expect(200);
      expect(gardenDoc.body.data.category).toBe('NATURE_PARK');
      expect(gardenDoc.body.data.contactInfo?.website).toBe('https://spice.example');

      // A second pass skips them, and the suggestions now show them as added.
      const again = await request(app.getHttpServer())
        .post(`/api/v1/admin/destinations/${destinationId}/places/quick-add`)
        .set(editor())
        .send({ placeIds: ['qa-1'] })
        .expect(200);
      expect(again.body.data.results[0]).toMatchObject({ status: 'skipped', existingId: fort.id });
      const sug2 = await request(app.getHttpServer())
        .get(`/api/v1/admin/destinations/${destinationId}/place-suggestions?group=sights`)
        .set(editor())
        .expect(200);
      expect(sug2.body.data.results.every((r: any) => r.alreadyAdded)).toBe(true);

      const audit = await connection.collection('audit_logs').countDocuments({ targetId: fort.id, action: 'PLACE_CREATED' });
      expect(audit).toBe(1);

      await request(app.getHttpServer())
        .post(`/api/v1/admin/destinations/${destinationId}/places/quick-add`)
        .set(editor())
        .send({ placeIds: ['a', 'b', 'c', 'd', 'e', 'f'] })
        .expect(400);
      await request(app.getHttpServer())
        .get(`/api/v1/admin/destinations/${destinationId}/place-suggestions?group=nope`)
        .set(editor())
        .expect(400);
      await request(app.getHttpServer())
        .get(`/api/v1/admin/destinations/${destinationId}/place-suggestions`)
        .set('Authorization', `Bearer ${userToken}`)
        .expect(403);
    });
  });

  describe('5. AI Planner, Travel Integrations & Account Lifecycle', () => {
    it('AI Planner: generate (202), poll job, modify, and save', async () => {
      const genRes = await request(app.getHttpServer())
        .post('/api/v1/ai/itinerary/generate')
        .set('Authorization', `Bearer ${userToken}`)
        .send({
          destinationId,
          startDate: '2027-02-01',
          endDate: '2027-02-02',
          travelersCount: 2,
          budget: { amount: 20000, currency: 'INR' },
          travelStyle: ['BEACH'],
        })
        .expect(202);

      aiJobId = genRes.body.data.jobId;
      expect(genRes.body.data.status).toBe('PROCESSING');

      // Wait briefly for async job to finish
      await new Promise((r) => setTimeout(r, 400));

      const statusRes = await request(app.getHttpServer())
        .get(`/api/v1/ai/itinerary/jobs/${aiJobId}`)
        .set('Authorization', `Bearer ${userToken}`)
        .expect(200);
      expect(statusRes.body.data.status).toBe('COMPLETED');
      expect(statusRes.body.data.result.days.length).toBe(2);
    });

    it('Currency supported & Maps optimize-route work', async () => {
      const currRes = await request(app.getHttpServer())
        .get('/api/v1/currency/supported')
        .expect(200);
      expect(currRes.body.data).toContain('INR');

      const optRes = await request(app.getHttpServer())
        .post('/api/v1/maps/optimize-route')
        .set('Authorization', `Bearer ${userToken}`)
        .send({
          waypoints: [
            { latitude: 15.5553, longitude: 73.7517 },
            { latitude: 15.2993, longitude: 74.124 },
          ],
        })
        .expect(200);
      expect(optRes.body.data.optimizedWaypoints.length).toBe(2);
    });

    it('Admin dashboard returns metrics', async () => {
      const dash = await request(app.getHttpServer())
        .get('/api/v1/admin/dashboard')
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);
      expect(dash.body.data.usersCount).toBeGreaterThanOrEqual(3);
    });

    it('Account deactivate & reactivate', async () => {
      await request(app.getHttpServer())
        .post('/api/v1/auth/deactivate')
        .set('Authorization', `Bearer ${userToken}`)
        .send({ currentPassword: password, confirmation: true })
        .expect(200);

      await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({ email: userEmail, password })
        .expect(403);

      const reactivateRes = await request(app.getHttpServer())
        .post('/api/v1/auth/reactivate')
        .send({ email: userEmail, password })
        .expect(200);
      expect(reactivateRes.body.data.accessToken).toBeDefined();
    });
  });
});
