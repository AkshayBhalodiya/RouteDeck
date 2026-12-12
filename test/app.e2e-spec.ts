import { ValidationPipe } from '@nestjs/common';
import { NestExpressApplication } from '@nestjs/platform-express';
import { Test, TestingModule } from '@nestjs/testing';
import { getConnectionToken } from '@nestjs/mongoose';
import { Connection } from 'mongoose';
import request = require('supertest');
import { AppModule } from '../src/app.module';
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
          email: { $in: [userEmail, friendEmail, adminEmail] },
        }),
        connection.collection('destinations').deleteMany({
          slug: { $regex: `^e2e-goa-${runId}` },
        }),
        connection.collection('places').deleteMany({
          slug: { $regex: `^e2e-baga-${runId}` },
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
          estimatedVisitMinutes: 120,
          localCurrency: 'INR',
        })
        .expect(201);
      placeId = placeRes.body.data.id;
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
