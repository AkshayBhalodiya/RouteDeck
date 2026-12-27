import { ValidationPipe } from '@nestjs/common';
import { NestExpressApplication } from '@nestjs/platform-express';
import { Test, TestingModule } from '@nestjs/testing';
import { getConnectionToken } from '@nestjs/mongoose';
import { Connection } from 'mongoose';
import request = require('supertest');
import { AppModule } from '../src/app.module';
import { PlaceLookupService } from '../src/integrations/place-lookup/place-lookup.service';
import { TripsService } from '../src/modules/trips/trips.service';
import { todayDate } from '../src/modules/trips/trip-date-status';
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
        connection.collection('media_files').deleteMany({ purpose: 'PROFILE', uploadedBy: userId }),
        connection.collection('place_reports').deleteMany({
          userId: { $in: [userId, friendId] },
        }),
        connection.collection('feedback').deleteMany({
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

    it('POST /api/v1/users/me/profile-image -> stores the photo in the DB, serves it, and replaces the old one', async () => {
      const png = (w: number, h: number) => {
        const b = Buffer.alloc(64);
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
        b.writeUInt32BE(13, 8);
        b.write('IHDR', 12, 'ascii');
        b.writeUInt32BE(w, 16);
        b.writeUInt32BE(h, 20);
        return b;
      };
      const upload = (file: Buffer, contentType = 'image/png') =>
        request(app.getHttpServer())
          .post('/api/v1/users/me/profile-image')
          .set('Authorization', `Bearer ${userToken}`)
          .attach('file', file, { filename: 'avatar.png', contentType });

      const first = await upload(png(400, 400)).expect(201);
      expect(first.body.data.profileImageUrl).toMatch(/\/api\/v1\/media\/[\w-]+\.png$/);
      const firstPath = new URL(first.body.data.profileImageUrl).pathname;
      const img = await request(app.getHttpServer()).get(firstPath).expect(200);
      expect(img.headers['content-type']).toBe('image/png');

      const me = await request(app.getHttpServer())
        .get('/api/v1/users/me')
        .set('Authorization', `Bearer ${userToken}`)
        .expect(200);
      expect(me.body.data.profileImageUrl).toBe(first.body.data.profileImageUrl);

      // A new photo replaces the old one, which is deleted.
      const second = await upload(png(300, 300)).expect(201);
      expect(second.body.data.profileImageUrl).not.toBe(first.body.data.profileImageUrl);
      await request(app.getHttpServer()).get(new URL(second.body.data.profileImageUrl).pathname).expect(200);
      await request(app.getHttpServer()).get(firstPath).expect(404);

      // Bytes are checked, not the declared type.
      await upload(Buffer.from('not an image at all, just some text here'), 'image/jpeg').expect(400);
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

    it('GET /api/v1/destinations/search -> best match first, with the state of each city', async () => {
      const tag = `Zq${runId}`;
      const add = async (suffix: string, body: Record<string, unknown>) =>
        (await request(app.getHttpServer())
          .post('/api/v1/admin/destinations')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ slug: `e2e-goa-${runId}-${suffix}`, countryCode: 'IN', latitude: 20, longitude: 75, timezone: 'Asia/Kolkata', localCurrency: 'INR', description: 'A test place', ...body })
          .expect(201)).body.data.id as string;
      const state = await add('s', { name: `${tag}land`, type: DestinationType.STATE });
      const other = await add('o', { name: `North ${tag}land`, type: DestinationType.STATE });
      await add('c1', { name: `Old ${tag}land`, type: DestinationType.CITY, parentDestinationId: other });
      await add('c2', { name: `Bay ${tag}`, type: DestinationType.CITY, parentDestinationId: state });
      await add('c3', { name: `${tag}landpur`, type: DestinationType.CITY, parentDestinationId: state });
      await add('c4', { name: `Hill ${tag}`, type: DestinationType.CITY, description: `Near ${tag}land` });

      const res = await request(app.getHttpServer())
        .get(`/api/v1/destinations/search?q=${tag.toLowerCase()}land&limit=10`)
        .expect(200);
      const names = res.body.data.map((d: any) => d.name);
      // Exact, starts with, a word starts with, then a city of the state, then description only.
      expect(names).toEqual([`${tag}land`, `${tag}landpur`, `North ${tag}land`, `Old ${tag}land`, `Bay ${tag}`, `Hill ${tag}`]);
      expect(res.body.meta.total).toBe(6);
      expect(res.body.data[1].parent).toEqual({ id: state, name: `${tag}land`, type: DestinationType.STATE });

      // Characters that mean something in a regex are taken literally.
      await request(app.getHttpServer()).get('/api/v1/destinations/search?q=(%5B').expect(200);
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

    it('Sharing: pending invites show in members, can be cancelled, and reach people who sign up later', async () => {
      const auth = { Authorization: `Bearer ${userToken}` };
      const newcomerEmail = `e2e.newcomer.${runId}@routedeck.test`;
      const otherEmail = `e2e.other.${runId}@routedeck.test`;

      const inv = await request(app.getHttpServer())
        .post(`/api/v1/trips/${tripId}/invitations`)
        .set(auth)
        .send({ email: newcomerEmail, role: TripRole.EDITOR })
        .expect(201);
      expect(inv.body.data.hasAccount).toBe(false);

      // Inviting the same email again while it is pending is refused.
      await request(app.getHttpServer())
        .post(`/api/v1/trips/${tripId}/invitations`)
        .set(auth)
        .send({ email: newcomerEmail, role: TripRole.EDITOR })
        .expect(409);

      const other = await request(app.getHttpServer())
        .post(`/api/v1/trips/${tripId}/invitations`)
        .set(auth)
        .send({ email: otherEmail, role: TripRole.VIEWER })
        .expect(201);

      const members = await request(app.getHttpServer())
        .get(`/api/v1/trips/${tripId}/members`)
        .set(auth)
        .expect(200);
      const pending = members.body.data.filter((m: any) => m.status === 'PENDING');
      expect(pending.map((m: any) => m.email).sort()).toEqual([newcomerEmail, otherEmail].sort());
      expect(pending.every((m: any) => m.userId === null && m.invitationId)).toBe(true);

      // Viewers can't cancel; the owner can.
      await request(app.getHttpServer())
        .delete(`/api/v1/trips/${tripId}/invitations/${other.body.data.invitationId}`)
        .set('Authorization', `Bearer ${friendToken}`)
        .expect(403);
      await request(app.getHttpServer())
        .delete(`/api/v1/trips/${tripId}/invitations/${other.body.data.invitationId}`)
        .set(auth)
        .expect(200);

      // An expired invite no longer blocks a new one.
      await connection
        .collection('trip_invitations')
        .updateOne({ _id: inv.body.data.invitationId as any }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
      const again = await request(app.getHttpServer())
        .post(`/api/v1/trips/${tripId}/invitations`)
        .set(auth)
        .send({ email: newcomerEmail, role: TripRole.EDITOR })
        .expect(201);

      // The newcomer signs up later: the invitation is in their list and notifications.
      const reg = await request(app.getHttpServer())
        .post('/api/v1/auth/register')
        .send({ displayName: 'E2E Newcomer', email: newcomerEmail, password })
        .expect(201);
      const newcomer = { Authorization: `Bearer ${reg.body.data.accessToken}` };
      const mine = await request(app.getHttpServer()).get('/api/v1/trips/invitations').set(newcomer).expect(200);
      expect(mine.body.data.map((i: any) => i.invitationId)).toEqual([again.body.data.invitationId]);
      const notes = await request(app.getHttpServer()).get('/api/v1/notifications').set(newcomer).expect(200);
      expect(notes.body.data.some((n: any) => n.type === 'TRIP_INVITATION' && n.metadata?.tripId === tripId)).toBe(true);

      await request(app.getHttpServer())
        .post(`/api/v1/trips/invitations/${again.body.data.invitationId}/accept`)
        .set(newcomer)
        .expect(201);
      const trips = await request(app.getHttpServer()).get('/api/v1/trips').set(newcomer).expect(200);
      expect(trips.body.data.map((t: any) => t.id)).toContain(tripId);

      await connection.collection('users').deleteMany({ email: newcomerEmail });
      await connection.collection('trip_members').deleteMany({ userId: reg.body.data.user.id });
      await connection.collection('trip_invitations').deleteMany({ tripId });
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

      // Two stops on one day count as one planned day, in the list and on the trip.
      const list = await request(app.getHttpServer())
        .get('/api/v1/trips')
        .set('Authorization', `Bearer ${userToken}`)
        .expect(200);
      const listed = list.body.data.find((t: any) => t.id === tripId);
      expect(listed.plannedDays).toBe(1);
      const one = await request(app.getHttpServer())
        .get(`/api/v1/trips/${tripId}`)
        .set('Authorization', `Bearer ${userToken}`)
        .expect(200);
      expect(one.body.data.plannedDays).toBe(1);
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

  describe('12. Rule-based trip planner (no AI)', () => {
    const plannerDestId = `e2e-planner-dest-${runId}`;
    let plannedTripId = '';
    const weekly = (open: string, close: string, closedOn: string[] = []) => ({
      timezone: 'Asia/Kolkata',
      weekly: ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'].map((day) =>
        closedOn.includes(day) ? { day, closed: true } : { day, periods: [{ open, close }] },
      ),
    });
    const plannerPlace = (slug: string, over: Record<string, any>) => {
      const lat = 24.58 + Math.random() * 0.02;
      const lng = 73.68 + Math.random() * 0.02;
      return {
        _id: `e2e-planner-${slug}-${runId}`,
        destinationId: plannerDestId,
        name: `Planner ${slug}`,
        slug: `e2e-baga-${runId}-planner-${slug}`,
        category: PlaceCategory.TOURIST_ATTRACTION,
        description: '',
        latitude: lat,
        longitude: lng,
        location: { type: 'Point', coordinates: [lng, lat] },
        status: 'ACTIVE',
        publishState: 'PUBLISHED',
        images: [],
        ...over,
      };
    };

    beforeAll(async () => {
      await connection.collection('destinations').insertOne({
        _id: plannerDestId as any,
        name: 'Planner Town',
        slug: `e2e-goa-${runId}-planner`,
        type: DestinationType.CITY,
        countryCode: 'IN',
        latitude: 24.58,
        longitude: 73.68,
        timezone: 'Asia/Kolkata',
        localCurrency: 'INR',
        status: 'ACTIVE',
      });
      await connection.collection('places').insertMany([
        plannerPlace('fort', {
          category: PlaceCategory.HISTORICAL_PLACE,
          tags: ['HISTORY', 'LANDMARK'],
          openingHours: weekly('09:30', '17:30', ['MON']),
          visitDuration: { minMinutes: 60, maxMinutes: 120 },
          entryFee: { isFree: false, prices: [{ label: 'Adult', amount: 300, currency: 'INR' }, { label: 'Child', amount: 100, currency: 'INR' }] },
        }),
        plannerPlace('museum', { category: PlaceCategory.MUSEUM, tags: ['HISTORY'], openingHours: weekly('10:00', '17:00') }),
        plannerPlace('ghat', { tags: ['SUNSET', 'PHOTOGRAPHY'], entryFee: { isFree: true } }),
        plannerPlace('market', { category: PlaceCategory.SHOPPING, tags: ['SHOPPING'] }),
        plannerPlace('cafe', { category: PlaceCategory.CAFE, latitude: 24.59, longitude: 73.69, location: { type: 'Point', coordinates: [73.69, 24.59] } }),
        plannerPlace('draft', { tags: ['HISTORY'], publishState: 'DRAFT' }),
      ] as any[]);
    });

    afterAll(async () => {
      await connection.collection('destinations').deleteMany({ _id: plannerDestId as any });
      if (plannedTripId) {
        await Promise.all([
          connection.collection('trips').deleteMany({ _id: plannedTripId as any }),
          connection.collection('trip_members').deleteMany({ tripId: plannedTripId }),
          connection.collection('itinerary_days').deleteMany({ tripId: plannedTripId }),
          connection.collection('itinerary_items').deleteMany({ tripId: plannedTripId }),
        ]);
      }
    });

    it('POST /planner/trips -> creates a trip with a timed itinerary from preferences', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/v1/planner/trips')
        .set('Authorization', `Bearer ${userToken}`)
        .send({
          destinationId: plannerDestId,
          startDate: '2027-01-11', // Monday: the fort is closed
          endDate: '2027-01-12',
          interests: ['HISTORY'],
          pace: 'BALANCED',
          adults: 2,
          children: 1,
        })
        .expect(201);
      const { trip, itinerary, plan } = res.body.data;
      plannedTripId = trip.id;
      expect(trip.name).toBe('Planner Town trip');
      expect(trip.travelersCount).toBe(3);
      expect(itinerary.days).toHaveLength(2);
      expect(itinerary.days.map((d: any) => d.date)).toEqual(['2027-01-11', '2027-01-12']);

      const all = itinerary.days.flatMap((d: any) => d.items);
      const placeIds = all.map((i: any) => i.placeId).filter(Boolean);
      expect(new Set(placeIds).size).toBe(placeIds.length);
      expect(placeIds).not.toContain(`e2e-planner-draft-${runId}`);
      expect(all.every((i: any) => /^\d\d:\d\d$/.test(i.startTime) && /^\d\d:\d\d$/.test(i.endTime))).toBe(true);

      const fortOnMonday = itinerary.days[0].items.find((i: any) => i.placeId === `e2e-planner-fort-${runId}`);
      expect(fortOnMonday).toBeUndefined();
      const fort = all.find((i: any) => i.placeId === `e2e-planner-fort-${runId}`);
      expect(fort).toBeDefined();
      expect(fort.estimatedCost).toEqual({ amount: 700, currency: 'INR' });
      expect(fort.type).toBe(ItineraryItemType.PLACE);
      // The plan respects opening hours, so the itinerary has no hour warnings.
      expect(itinerary.warnings).toEqual([]);
      expect(plan.placesAvailable).toBe(5);
      expect(plan.placesScheduled).toBeGreaterThanOrEqual(3);

      // The user can edit it like any other trip.
      const edit = await request(app.getHttpServer())
        .delete(`/api/v1/trips/${plannedTripId}/itinerary/items/${fort.id}`)
        .set('Authorization', `Bearer ${userToken}`);
      expect(edit.status).toBe(200);
    });

    it('POST /trips/:id/itinerary/auto-plan -> needs replace when the itinerary has stops', async () => {
      const res = await request(app.getHttpServer())
        .post(`/api/v1/trips/${plannedTripId}/itinerary/auto-plan`)
        .set('Authorization', `Bearer ${userToken}`)
        .send({ pace: 'RELAXED' })
        .expect(409);
      expect(res.body.code ?? res.body.error?.code).toBe('ITINERARY_NOT_EMPTY');
    });

    it('POST /trips/:id/itinerary/auto-plan with replace -> plans it again', async () => {
      const res = await request(app.getHttpServer())
        .post(`/api/v1/trips/${plannedTripId}/itinerary/auto-plan`)
        .set('Authorization', `Bearer ${userToken}`)
        .send({ pace: 'RELAXED', interests: ['SHOPPING'], replace: true })
        .expect(201);
      const { itinerary, plan } = res.body.data;
      expect(plan.pace).toBe('RELAXED');
      expect(itinerary.days).toHaveLength(2);
      const first = itinerary.days[0].items.find((i: any) => i.placeId);
      expect(first.placeId).toBe(`e2e-planner-market-${runId}`);
      const days = await connection.collection('itinerary_days').countDocuments({ tripId: plannedTripId });
      expect(days).toBe(2);
    });

    it('auto-plan -> 403 for someone not on the trip, 400 for unknown pace', async () => {
      await request(app.getHttpServer())
        .post(`/api/v1/trips/${plannedTripId}/itinerary/auto-plan`)
        .set('Authorization', `Bearer ${friendToken}`)
        .send({ replace: true })
        .expect((r) => expect([403, 404]).toContain(r.status));
      await request(app.getHttpServer())
        .post('/api/v1/planner/trips')
        .set('Authorization', `Bearer ${userToken}`)
        .send({ destinationId: plannerDestId, startDate: '2027-01-11', endDate: '2027-01-12', pace: 'FAST' })
        .expect(400);
      await request(app.getHttpServer())
        .post('/api/v1/planner/trips')
        .set('Authorization', `Bearer ${userToken}`)
        .send({ destinationId: plannerDestId, startDate: '2027-01-01', endDate: '2027-03-01' })
        .expect(400);
    });

    it('POST /planner/trips with booked tickets -> plans around them and saves them on the trip', async () => {
      const travel = {
        arrival: { mode: 'TRAIN', time: '11:00', reference: 'PNR 42' },
        departure: { mode: 'FLIGHT', time: '18:00' },
      };
      const res = await request(app.getHttpServer())
        .post('/api/v1/planner/trips')
        .set('Authorization', `Bearer ${userToken}`)
        .send({ destinationId: plannerDestId, startDate: '2027-01-11', endDate: '2027-01-12', travel })
        .expect(201);
      const { trip, itinerary } = res.body.data;
      expect(trip.travel).toEqual(travel);
      const [day1, day2] = itinerary.days;
      expect(day1.items[0]).toMatchObject({ type: 'TRANSPORT', name: 'Arrive by train', startTime: '11:00' });
      expect(day1.items.slice(1).every((i: any) => i.startTime >= '12:00')).toBe(true);
      const last = day2.items[day2.items.length - 1];
      expect(last).toMatchObject({ type: 'TRANSPORT', name: 'Leave by flight', startTime: '15:00', endTime: '18:00' });

      // Auto-plan reuses the saved tickets; new travel replaces them.
      const again = await request(app.getHttpServer())
        .post(`/api/v1/trips/${trip.id}/itinerary/auto-plan`)
        .set('Authorization', `Bearer ${userToken}`)
        .send({ replace: true })
        .expect(201);
      expect(again.body.data.itinerary.days[0].items[0].name).toBe('Arrive by train');
      const changed = await request(app.getHttpServer())
        .post(`/api/v1/trips/${trip.id}/itinerary/auto-plan`)
        .set('Authorization', `Bearer ${userToken}`)
        .send({ replace: true, travel: { startTime: '14:00' } })
        .expect(201);
      const firstDay = changed.body.data.itinerary.days[0].items;
      expect(firstDay.some((i: any) => i.type === 'TRANSPORT')).toBe(false);
      expect(firstDay.every((i: any) => i.startTime >= '14:00')).toBe(true);
      const saved = await request(app.getHttpServer())
        .get(`/api/v1/trips/${trip.id}`)
        .set('Authorization', `Bearer ${userToken}`)
        .expect(200);
      expect(saved.body.data.travel).toEqual({ startTime: '14:00' });

      // PUT /trips/:id clears it with null.
      const cleared = await request(app.getHttpServer())
        .put(`/api/v1/trips/${trip.id}`)
        .set('Authorization', `Bearer ${userToken}`)
        .send({ travel: null })
        .expect(200);
      expect(cleared.body.data.travel).toBeNull();
    });

    it('POST /planner/trips -> 400 for a bad ticket time or mode', async () => {
      for (const travel of [{ arrival: { mode: 'TRAIN', time: '9am' } }, { departure: { mode: 'BOAT', time: '09:00' } }, { startTime: '24:00' }]) {
        await request(app.getHttpServer())
          .post('/api/v1/planner/trips')
          .set('Authorization', `Bearer ${userToken}`)
          .send({ destinationId: plannerDestId, startDate: '2027-01-11', endDate: '2027-01-12', travel })
          .expect(400);
      }
    });
  });

  describe('13. Trip statuses follow the calendar', () => {
    const made: string[] = [];
    const ymd = (offsetDays: number) =>
      todayDate(new Date(Date.now() + offsetDays * 86400000));
    const createTrip = async (start: string, end: string) => {
      const res = await request(app.getHttpServer())
        .post('/api/v1/trips')
        .set('Authorization', `Bearer ${userToken}`)
        .send({ name: 'Expiry Trip', destinationId, startDate: start, endDate: end })
        .expect(201);
      made.push(res.body.data.id);
      return res.body.data;
    };

    afterAll(async () => {
      await connection.collection('trips').deleteMany({ _id: { $in: made as any[] } });
      await connection.collection('trip_members').deleteMany({ tripId: { $in: made } });
    });

    it('a trip created with a start date already gone is EXPIRED; a future one stays PLANNING', async () => {
      expect((await createTrip(ymd(-3), ymd(2))).status).toBe('EXPIRED');
      expect((await createTrip(ymd(0), ymd(2))).status).toBe('PLANNING');
    });

    it('a PLANNING trip is EXPIRED when read after its start date passes; a CANCELLED one is kept', async () => {
      const planning = await createTrip(ymd(5), ymd(7));
      const cancelled = await createTrip(ymd(5), ymd(7));
      await request(app.getHttpServer())
        .patch(`/api/v1/trips/${cancelled.id}/status`)
        .set('Authorization', `Bearer ${userToken}`)
        .send({ status: 'CANCELLED' })
        .expect(200);
      // Simulate time passing: move both start dates into the past directly in the DB.
      await connection
        .collection('trips')
        .updateMany({ _id: { $in: [planning.id, cancelled.id] } as any }, { $set: { startDate: ymd(-1) } });

      const list = await request(app.getHttpServer())
        .get('/api/v1/trips?status=PLANNING&limit=100')
        .set('Authorization', `Bearer ${userToken}`)
        .expect(200);
      expect(list.body.data.map((t: any) => t.id)).not.toContain(planning.id);

      const one = await request(app.getHttpServer())
        .get(`/api/v1/trips/${planning.id}`)
        .set('Authorization', `Bearer ${userToken}`)
        .expect(200);
      expect(one.body.data.status).toBe('EXPIRED');

      const other = await request(app.getHttpServer())
        .get(`/api/v1/trips/${cancelled.id}`)
        .set('Authorization', `Bearer ${userToken}`)
        .expect(200);
      expect(other.body.data.status).toBe('CANCELLED');
    });

    it('moving an EXPIRED trip to a future start date puts it back in PLANNING', async () => {
      const trip = await createTrip(ymd(-2), ymd(1));
      expect(trip.status).toBe('EXPIRED');
      const res = await request(app.getHttpServer())
        .put(`/api/v1/trips/${trip.id}`)
        .set('Authorization', `Bearer ${userToken}`)
        .send({ startDate: ymd(10), endDate: ymd(12) })
        .expect(200);
      expect(res.body.data.status).toBe('PLANNING');
    });

    it('the hourly sweep expires stale planning trips without anyone reading them', async () => {
      const trip = await createTrip(ymd(4), ymd(6));
      await connection.collection('trips').updateOne({ _id: trip.id as any }, { $set: { startDate: ymd(-4) } });
      await app.get(TripsService).advanceStatusesByDate();
      const doc = await connection.collection('trips').findOne({ _id: trip.id as any });
      expect(doc?.status).toBe('EXPIRED');
    });

    const setStatus = (id: string, status: string) =>
      request(app.getHttpServer())
        .patch(`/api/v1/trips/${id}/status`)
        .set('Authorization', `Bearer ${userToken}`)
        .send({ status })
        .expect(200);
    const statusOf = async (id: string) =>
      (
        await request(app.getHttpServer())
          .get(`/api/v1/trips/${id}`)
          .set('Authorization', `Bearer ${userToken}`)
          .expect(200)
      ).body.data.status;
    const moveDates = (id: string, start: string, end: string) =>
      connection.collection('trips').updateOne({ _id: id as any }, { $set: { startDate: start, endDate: end } });

    it('an UPCOMING trip becomes ONGOING on its start date and COMPLETED after its end date', async () => {
      const trip = await createTrip(ymd(3), ymd(5));
      expect((await setStatus(trip.id, 'UPCOMING')).body.data.status).toBe('UPCOMING');

      await moveDates(trip.id, ymd(0), ymd(2)); // starts today
      expect(await statusOf(trip.id)).toBe('ONGOING');

      await moveDates(trip.id, ymd(-3), ymd(-1)); // ended yesterday
      const list = await request(app.getHttpServer())
        .get('/api/v1/trips?limit=100')
        .set('Authorization', `Bearer ${userToken}`)
        .expect(200);
      expect(list.body.data.find((t: any) => t.id === trip.id).status).toBe('COMPLETED');
    });

    it('the hourly sweep also moves UPCOMING and ONGOING trips; CANCELLED and early COMPLETED are kept', async () => {
      const up = await createTrip(ymd(3), ymd(5));
      const on = await createTrip(ymd(3), ymd(5));
      const cancelled = await createTrip(ymd(3), ymd(5));
      const doneEarly = await createTrip(ymd(3), ymd(5));
      await setStatus(up.id, 'UPCOMING');
      await setStatus(on.id, 'ONGOING');
      await setStatus(cancelled.id, 'CANCELLED');
      await setStatus(doneEarly.id, 'COMPLETED');
      await moveDates(up.id, ymd(-1), ymd(1));
      await moveDates(on.id, ymd(-4), ymd(-2));
      await moveDates(cancelled.id, ymd(-4), ymd(-2));

      await app.get(TripsService).advanceStatusesByDate();
      const col = connection.collection('trips');
      expect((await col.findOne({ _id: up.id as any }))?.status).toBe('ONGOING');
      expect((await col.findOne({ _id: on.id as any }))?.status).toBe('COMPLETED');
      expect((await col.findOne({ _id: cancelled.id as any }))?.status).toBe('CANCELLED');
      expect((await col.findOne({ _id: doneEarly.id as any }))?.status).toBe('COMPLETED');
    });

    it('choosing a status or editing dates lands on the one that fits the calendar', async () => {
      const trip = await createTrip(ymd(-1), ymd(2)); // started yesterday → EXPIRED
      expect((await setStatus(trip.id, 'UPCOMING')).body.data.status).toBe('ONGOING');

      const moved = await request(app.getHttpServer())
        .put(`/api/v1/trips/${trip.id}`)
        .set('Authorization', `Bearer ${userToken}`)
        .send({ startDate: ymd(20), endDate: ymd(22) })
        .expect(200);
      expect(moved.body.data.status).toBe('UPCOMING');

      // Editing only the name leaves the status alone.
      const renamed = await request(app.getHttpServer())
        .put(`/api/v1/trips/${trip.id}`)
        .set('Authorization', `Bearer ${userToken}`)
        .send({ name: 'Renamed trip' })
        .expect(200);
      expect(renamed.body.data.status).toBe('UPCOMING');
    });

    // Fills `days` itinerary days with one stop each, straight in the DB.
    const planDays = async (tripId: string, days: number) => {
      for (let n = 1; n <= days; n++) {
        const dayId = `${tripId}-d${n}`;
        await connection.collection('itinerary_days').insertOne({ _id: dayId as any, tripId, dayNumber: n, title: `Day ${n}` });
        await connection.collection('itinerary_items').insertOne({ _id: `${dayId}-i` as any, tripId, itineraryDayId: dayId, name: 'Stop', type: 'ACTIVITY', displayOrder: 0 });
      }
    };
    afterAll(async () => {
      await connection.collection('itinerary_days').deleteMany({ tripId: { $in: made } });
      await connection.collection('itinerary_items').deleteMany({ tripId: { $in: made } });
    });

    it('"today" is the date in India: a new day starts at midnight IST, not 5:30 AM', () => {
      expect(todayDate(new Date('2026-12-26T18:29:00Z'))).toBe('2026-12-26'); // 11:59 PM IST
      expect(todayDate(new Date('2026-12-26T18:30:00Z'))).toBe('2026-12-27'); // midnight IST
      expect(todayDate(new Date('2026-12-27T05:00:00Z'))).toBe('2026-12-27');
    });

    it('a fully planned PLANNING trip becomes ONGOING on its start day; a partly planned one stays PLANNING', async () => {
      const full = await createTrip(ymd(0), ymd(2)); // 3 days
      const partly = await createTrip(ymd(0), ymd(2));
      await planDays(full.id, 3);
      await planDays(partly.id, 2);
      expect(await statusOf(full.id)).toBe('ONGOING');
      expect(await statusOf(partly.id)).toBe('PLANNING');

      const future = await createTrip(ymd(3), ymd(4));
      await planDays(future.id, 2);
      expect(await statusOf(future.id)).toBe('PLANNING');
    });

    it('the sweep starts fully planned trips instead of expiring them; unplanned ones still expire', async () => {
      const full = await createTrip(ymd(4), ymd(6));
      const partly = await createTrip(ymd(4), ymd(6));
      await planDays(full.id, 3);
      await planDays(partly.id, 1);
      await moveDates(full.id, ymd(-1), ymd(1));
      await moveDates(partly.id, ymd(-1), ymd(1));

      await app.get(TripsService).advanceStatusesByDate();
      const col = connection.collection('trips');
      expect((await col.findOne({ _id: full.id as any }))?.status).toBe('ONGOING');
      expect((await col.findOne({ _id: partly.id as any }))?.status).toBe('EXPIRED');
    });
  });

  describe('14. Best time to visit, seasons and crowds', () => {
    const admin = () => ({ Authorization: `Bearer ${adminToken}` });
    const importCsv = (entity: string, lines: string[], qs = '') =>
      request(app.getHttpServer())
        .post(`/api/v1/admin/import/${entity}${qs}`)
        .set(admin())
        .attach('file', Buffer.from(lines.join('\n'), 'utf8'), { filename: `e2e-${runId}-${entity}.csv`, contentType: 'text/csv' });
    const importedSlug = `e2e-season-${runId}`;

    afterAll(async () => {
      await connection.collection('destinations').deleteMany({ slug: importedSlug });
    });

    it('Destinations take best, peak and avoid months; the app reads them', async () => {
      await request(app.getHttpServer())
        .put(`/api/v1/admin/destinations/${destinationId}`)
        .set(admin())
        .send({ bestTimeToVisit: { months: [1, 11, 12, 2, 11], peakMonths: [12, 1], avoidMonths: [7, 6], avoidReason: ' Monsoon ' } })
        .expect(200);
      const pub = await request(app.getHttpServer()).get(`/api/v1/destinations/${destinationId}`).expect(200);
      expect(pub.body.data.bestTimeToVisit).toEqual({ months: [1, 2, 11, 12], peakMonths: [1, 12], avoidMonths: [6, 7], avoidReason: 'Monsoon' });

      const clash = await request(app.getHttpServer())
        .put(`/api/v1/admin/destinations/${destinationId}`)
        .set(admin())
        .send({ bestTimeToVisit: { months: [6], avoidMonths: [6] } })
        .expect(400);
      expect(JSON.stringify(clash.body)).toContain('bestTimeToVisit.avoidMonths');
      await request(app.getHttpServer())
        .put(`/api/v1/admin/destinations/${destinationId}`)
        .set(admin())
        .send({ bestTimeToVisit: { months: [13] } })
        .expect(400);
    });

    it('Places take busy hours, quiet hours, busy days and months to avoid', async () => {
      const res = await request(app.getHttpServer())
        .put(`/api/v1/admin/places/${placeId}`)
        .set(admin())
        .send({
          bestTimeToVisit: {
            timeOfDay: ['MORNING'],
            months: [11, 12],
            avoidMonths: [6],
            avoidReason: 'Rough sea',
            busyHours: [{ from: '16:00', to: '19:00' }, { from: '11:00', to: '13:00' }],
            quietHours: [{ from: '07:00', to: '09:30' }],
            busyDays: ['SUN', 'SAT', 'SUN'],
            crowdNote: 'Packed at sunset',
          },
        });
      expect(res.status).toBe(200);
      const pub = await request(app.getHttpServer()).get(`/api/v1/places/${placeId}`).expect(200);
      expect(pub.body.data.bestTimeToVisit).toEqual({
        timeOfDay: ['MORNING'],
        months: [11, 12],
        avoidMonths: [6],
        avoidReason: 'Rough sea',
        busyHours: [{ from: '11:00', to: '13:00' }, { from: '16:00', to: '19:00' }],
        quietHours: [{ from: '07:00', to: '09:30' }],
        busyDays: ['SUN', 'SAT'],
        crowdNote: 'Packed at sunset',
      });

      const bad = await request(app.getHttpServer())
        .put(`/api/v1/admin/places/${placeId}`)
        .set(admin())
        .send({ bestTimeToVisit: { busyHours: [{ from: '18:00', to: '10:00' }], quietHours: [{ from: '7am', to: '9' }] } })
        .expect(400);
      expect(JSON.stringify(bad.body)).toMatch(/HH:mm/);
      const backwards = await request(app.getHttpServer())
        .put(`/api/v1/admin/places/${placeId}`)
        .set(admin())
        .send({ bestTimeToVisit: { busyHours: [{ from: '18:00', to: '10:00' }] } })
        .expect(400);
      expect(JSON.stringify(backwards.body)).toContain('must end after it starts');
    });

    it('Imports read month names and time ranges; update mode keeps parts left empty; export writes them back', async () => {
      const dest = await importCsv('destinations', [
        'name,slug,type,countryCode,latitude,longitude,bestMonths,peakMonths,avoidMonths,avoidReason,seasonNote',
        `Season Town,${importedSlug},CITY,IN,24.58,73.71,Oct|November|3,Dec|Jan,May|Jun,Very hot,Lakes full after monsoon`,
      ]).expect(201);
      expect(dest.body.data.rows[0]).toMatchObject({ status: 'created' });
      const saved = await connection.collection('destinations').findOne({ slug: importedSlug });
      expect(saved?.bestTimeToVisit).toEqual({ months: [3, 10, 11], peakMonths: [1, 12], avoidMonths: [5, 6], avoidReason: 'Very hot', note: 'Lakes full after monsoon' });

      const badDest = await importCsv('destinations', [
        'name,slug,type,countryCode,latitude,longitude,bestMonths',
        `Bad Season,${importedSlug}-bad,CITY,IN,24.58,73.71,Smarch`,
      ], '?dryRun=true').expect(201);
      expect(badDest.body.data.rows[0].message).toContain('is not a month');

      const slug = `e2e-baga-${runId}`;
      const upd = await importCsv('places', [
        'slug,quietHours,busyDays,peakMonths',
        `${slug},06:30-08:00|21:00 - 22:00,Saturday|sun,Dec`,
      ], '?mode=update').expect(201);
      expect(upd.body.data).toMatchObject({ updated: 1, failed: 0 });
      const place = await request(app.getHttpServer()).get(`/api/v1/admin/places/${placeId}`).set(admin()).expect(200);
      expect(place.body.data.bestTimeToVisit).toMatchObject({
        months: [11, 12],
        peakMonths: [12],
        avoidMonths: [6],
        busyHours: [{ from: '11:00', to: '13:00' }, { from: '16:00', to: '19:00' }],
        quietHours: [{ from: '06:30', to: '08:00' }, { from: '21:00', to: '22:00' }],
        busyDays: ['SAT', 'SUN'],
      });

      const badPlace = await importCsv('places', ['slug,busyHours', `${slug},noon-ish`], '?mode=update&dryRun=true').expect(201);
      expect(badPlace.body.data.rows[0].message).toContain('not a time range');

      const out = await request(app.getHttpServer())
        .get(`/api/v1/admin/export/places?format=csv&destinationId=${destinationId}`)
        .set(admin())
        .expect(200);
      const [header, ...lines] = out.text.replace(/^\uFEFF/, '').trim().split(/\r?\n/);
      const cols = header.split(',');
      const row = lines.find((l) => l.startsWith(`E2E Baga Beach,${slug},`) || l.includes(`,${slug},`))!;
      expect(row).toBeDefined();
      for (const c of ['bestMonths', 'peakMonths', 'avoidMonths', 'busyHours', 'quietHours', 'busyDays', 'crowdNote']) expect(cols).toContain(c);
      expect(row).toContain('Nov|Dec');
      expect(row).toContain('06:30-08:00|21:00-22:00');
      expect(row).toContain('SAT|SUN');
    });
  });

  describe('15. Destinations added by app search', () => {
    const user = () => ({ Authorization: `Bearer ${userToken}` });
    const admin = () => ({ Authorization: `Bearer ${adminToken}` });
    const cityName = `Jaisalmer${runId}`;
    const cityPlaceId = `e2e-gp-city-${runId}`;
    // Places per kind, by number: well-known ones have a Wikidata link.
    const groupPlaces: Record<string, { n: number[]; known: number[] }> = {
      'tourism.sights': { n: [0, 1, 2, 3, 4, 5, 6], known: [0, 1, 2] },
      'religion.place_of_worship': { n: [10, 11, 12, 13], known: [10, 11] },
      natural: { n: [20, 21, 22], known: [20] },
      activity: { n: [], known: [] },
    };
    const sightId = (n: number) => `e2e-gp-sight-${runId}-${n}`;
    const sightName = (n: number) => `E2E Sight ${runId} ${n}`;
    // Wikipedia languages per well-known place (Wikidata sitelinks).
    const languages: Record<number, number> = { 0: 40, 1: 2, 2: 8, 10: 5, 11: 1, 20: 3 };
    // 4 loved by travellers (3+ languages, most first), then the best known up to 6. No unknown filler.
    const expectedSights = [0, 2, 10, 20, 1, 11];
    const placesFilters: string[] = [];
    let fetchSpy: jest.SpyInstance;
    let keySpy: jest.SpyInstance;
    let newId = '';
    let geocodeCalls = 0;
    // The city's Wikivoyage guide; none until the guide test.
    let guideText = '';

    const json = (body: any) =>
      ({ ok: true, status: 200, json: async () => body }) as unknown as Response;

    beforeAll(() => {
      app.get(PlaceLookupService).clearCache();
      keySpy = jest.spyOn(PlaceLookupService.prototype as any, 'apiKey', 'get').mockReturnValue('e2e-key');
      fetchSpy = jest.spyOn(global, 'fetch').mockImplementation(async (input: any) => {
        const url = new URL(String(input));
        if (url.host === 'api.geoapify.com' && url.pathname === '/v1/geocode/search' && url.searchParams.get('text')!.startsWith('Lake Walk')) {
          return json({ results: [{ result_type: 'street', place_id: 'e2e-lake-walk', name: `Lake Walk ${runId}`, lat: 26.92, lon: 70.91 }] });
        }
        if (url.host === 'en.wikivoyage.org') {
          if (guideText && url.searchParams.get('page') === cityName) return json({ parse: { title: cityName, wikitext: guideText } });
          return json({ error: { code: 'missingtitle' } });
        }
        if (url.host === 'api.geoapify.com' && ['/v1/geocode/search', '/v1/geocode/autocomplete'].includes(url.pathname)) {
          geocodeCalls++;
          return json({
            results: [
              { result_type: 'street', place_id: 'e2e-street', name: `${cityName} Road`, lat: 26.9, lon: 70.9, country_code: 'in' },
              {
                result_type: 'city', place_id: cityPlaceId, city: cityName, state: 'Rajasthan', country: 'India',
                country_code: 'in', lat: 26.9157, lon: 70.9083, timezone: { name: 'Asia/Kolkata' },
              },
            ],
          });
        }
        if (url.host === 'api.geoapify.com' && url.pathname === '/v2/places') {
          placesFilters.push(url.searchParams.get('filter')!);
          const cats = url.searchParams.get('categories')!;
          const g = Object.entries(groupPlaces).find(([k]) => cats.startsWith(k))?.[1] || { n: [], known: [] };
          return json({
            features: g.n.map((n, i) => ({
              properties: {
                place_id: sightId(n), name: sightName(n), lat: 26.91 + n / 1000, lon: 70.9, distance: i * 100,
                categories: ['tourism.sights'], ...(g.known.includes(n) ? { wiki_and_media: { wikidata: `Q${n}` } } : {}),
              },
            })),
          });
        }
        if (url.host === 'api.geoapify.com' && url.pathname === '/v2/place-details') {
          const id = url.searchParams.get('id')!;
          if (id === 'e2e-lake-walk') {
            return json({ features: [{ properties: { feature_type: 'details', place_id: id, name: `Lake Walk ${runId}`, lat: 26.92, lon: 70.91, categories: ['highway'] } }] });
          }
          const i = Number(id.split('-').pop());
          return json({
            features: [{
              properties: {
                feature_type: 'details', place_id: id, name: sightName(i), lat: 26.91 + i / 1000, lon: 70.9,
                categories: ['tourism.sights.fort'], formatted: `Sight ${i}, ${cityName}, Rajasthan, India`,
              },
            }],
          });
        }
        if (url.host === 'www.wikidata.org') {
          const ids = url.searchParams.get('ids')!.split('|');
          const entities = Object.fromEntries(
            ids.map((id) => {
              const n = languages[Number(id.slice(1))] || 0;
              const sitelinks = Object.fromEntries(Array.from({ length: n }, (_, i) => [`l${'a'.repeat(i)}wiki`, {}]));
              return [id, { id, sitelinks: { ...sitelinks, commonswiki: {} } }];
            }),
          );
          return json({ entities });
        }
        if (url.host === 'en.wikipedia.org') {
          if (url.searchParams.get('list') === 'geosearch') return json({ query: { geosearch: [] } });
          if (url.searchParams.get('titles') === cityName) {
            return json({ query: { pages: [{ title: cityName, extract: `${cityName} (Rajasthani: [dʒɛsəlmɛr] ⓘ) is a city in Rajasthan.`, description: 'city in India', fullurl: 'https://en.wikipedia.org/wiki/x', pageimage: 'Fort_poster.jpg' }] } });
          }
          if (url.searchParams.get('titles') === 'File:Fort_poster.jpg') {
            // Not a free licence: no photo, and the destination still opens.
            return json({ query: { pages: [{ imageinfo: [{ thumburl: 'https://upload.wikimedia.org/x.jpg', width: 2000, extmetadata: { LicenseShortName: { value: 'Fair use' } } }] }] } });
          }
          return json({ query: { pages: [{ missing: true }] } });
        }
        throw new Error(`Unexpected fetch in e2e: ${url}`);
      });
    });

    afterAll(async () => {
      fetchSpy?.mockRestore();
      keySpy?.mockRestore();
      app.get(PlaceLookupService).clearCache();
      if (newId) await connection.collection('places').deleteMany({ destinationId: newId });
      await connection.collection('destinations').deleteMany({ providerPlaceId: cityPlaceId });
    });

    it('Lookup needs sign-in and only offers towns, regions and countries', async () => {
      await request(app.getHttpServer()).get(`/api/v1/destinations/lookup?q=${cityName}`).expect(401);
      const res = await request(app.getHttpServer()).get(`/api/v1/destinations/lookup?q=${cityName}`).set(user()).expect(200);
      expect(res.body.data.results).toEqual([
        expect.objectContaining({ placeId: cityPlaceId, name: cityName, region: 'Rajasthan, India', type: 'CITY', countryCode: 'IN', existingId: null }),
      ]);
      expect(res.body.data.attribution.length).toBeGreaterThan(0);
    });

    it('Search suggestions and results offer the map match while we have no such destination', async () => {
      const short = await request(app.getHttpServer()).get('/api/v1/search/suggestions?q=ja').expect(200);
      expect(short.body.data.suggestions.find((x: any) => x.kind === 'NEW_DESTINATION')).toBeUndefined();

      const sug = await request(app.getHttpServer()).get(`/api/v1/search/suggestions?q=${cityName}`).expect(200);
      expect(sug.body.data.suggestions).toContainEqual(
        expect.objectContaining({ id: cityPlaceId, label: cityName, kind: 'NEW_DESTINATION', countryCode: 'IN', region: 'Rajasthan, India' }),
      );
      const before = geocodeCalls;
      await request(app.getHttpServer()).get(`/api/v1/search/suggestions?q=${cityName.toUpperCase()}`).expect(200);
      expect(geocodeCalls).toBe(before); // cached and shared, whatever the case

      const res = await request(app.getHttpServer()).get(`/api/v1/search?q=${cityName}`).expect(200);
      expect(res.body.data.newDestinations).toEqual([
        { id: null, placeId: cityPlaceId, name: cityName, region: 'Rajasthan, India', type: 'CITY', countryCode: 'IN' },
      ]);
    });

    it('A guest picks it: the destination opens at once, then places fill in on each refresh', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/v1/destinations/discover')
        .send({ q: cityName, placeId: cityPlaceId })
        .expect(200);
      const d = res.body.data;
      expect(d.created).toBe(true);
      expect(d.autoFill).toEqual({ added: 0, skipped: 0, failed: 0, remaining: 0, done: false });
      newId = d.destination.id;
      expect(d.destination).toMatchObject({
        name: cityName, type: 'CITY', countryCode: 'IN', timezone: 'Asia/Kolkata', localCurrency: 'INR',
        status: 'ACTIVE', autoAdded: true, verified: false, placesStatus: { added: 0, done: false },
        description: `${cityName} is a city in Rajasthan.`,
        imageUrl: null,
        imageCredit: null,
      });
      expect(d.destination.relatedPlaces).toEqual([]);
      for (const k of ['addedByUserId', 'reviewedBy', 'autoFill', 'providerPlaceId', 'viewCount']) expect(d.destination).not.toHaveProperty(k);

      const fill = await request(app.getHttpServer()).post(`/api/v1/destinations/${newId}/auto-fill`).expect(200);
      expect(fill.body.data).toEqual({ added: 6, skipped: 0, failed: 0, remaining: 0, done: true });
      // A town is searched in a circle round it, for each kind of place.
      expect(placesFilters.length).toBe(4);
      expect(placesFilters.every((f) => f.startsWith('circle:'))).toBe(true);

      const pub = await request(app.getHttpServer()).get(`/api/v1/destinations/${newId}`).expect(200);
      // Well-known places of every kind first, then others up to 12.
      expect(pub.body.data.relatedPlaces.map((p: any) => p.name).sort()).toEqual(expectedSights.map(sightName).sort());
      expect(pub.body.data.placesStatus).toEqual({ added: 6, done: true });
      const places = await request(app.getHttpServer()).get(`/api/v1/places?destinationId=${newId}`).expect(200);
      expect(places.body.data.length).toBe(6);
      expect(places.body.data[0].category).toBe('HISTORICAL_PLACE');

      // Curated destinations: auto-fill does nothing and they count as verified.
      const curated = await request(app.getHttpServer()).post(`/api/v1/destinations/${destinationId}/auto-fill`).expect(200);
      expect(curated.body.data.done).toBe(true);
      const cur = await request(app.getHttpServer()).get(`/api/v1/destinations/${destinationId}`).expect(200);
      expect(cur.body.data).toMatchObject({ autoAdded: false, verified: true });
    });

    it('Picking it again finds the same destination; search now shows it as ours', async () => {
      const again = await request(app.getHttpServer())
        .post('/api/v1/destinations/discover')
        .set(user())
        .send({ q: cityName, placeId: cityPlaceId })
        .expect(200);
      expect(again.body.data.created).toBe(false);
      expect(again.body.data.destination.id).toBe(newId);
      expect(again.body.data.autoFill.done).toBe(true);
      expect(again.body.data.destination.relatedPlaces.length).toBe(6);
      const look = await request(app.getHttpServer()).get(`/api/v1/destinations/lookup?q=${cityName}`).set(user()).expect(200);
      expect(look.body.data.results[0].existingId).toBe(newId);
      const res = await request(app.getHttpServer()).get(`/api/v1/search?q=${cityName}`).expect(200);
      expect(res.body.data.destinations.map((x: any) => x.id)).toContain(newId);
      expect(res.body.data.newDestinations).toEqual([]);

      await request(app.getHttpServer())
        .post('/api/v1/destinations/discover')
        .send({ q: cityName, placeId: 'not-in-results' })
        .expect(400);
    });

    it('Older fills are picked again: random places hidden, ones the team edited or users saved kept', async () => {
      // Three places an earlier fill added that aren't popular: one untouched, one edited by the team, one saved by a user.
      const extra: Record<string, string> = {};
      for (const k of ['random', 'edited', 'saved']) {
        const res = await request(app.getHttpServer())
          .post('/api/v1/admin/places')
          .set(admin())
          .send({ destinationId: newId, name: `E2E Old ${k} ${runId}`, slug: `e2e-baga-${runId}-old-${k}`, category: 'TOURIST_ATTRACTION', latitude: 26.5, longitude: 70.5 })
          .expect(201);
        extra[k] = res.body.data.id;
        await publishPlace(extra[k]);
        await connection.collection('places').updateOne(
          { _id: extra[k] as any },
          { $set: { provider: 'geoapify', providerPlaceId: `e2e-old-${k}-${runId}` }, $unset: { createdBy: '', updatedBy: '' } },
        );
      }
      await connection.collection('places').updateOne({ _id: extra.edited as any }, { $set: { updatedBy: 'some-admin' } });
      await request(app.getHttpServer()).post('/api/v1/users/me/saved').set(user()).send({ itemType: 'PLACE', itemId: extra.saved }).expect(201);

      const started = new Date(Date.now() - 86_400_000);
      await connection.collection('destinations').updateOne({ _id: newId as any }, {
        $set: {
          autoFill: { v: 2, pending: [], added: 9, skipped: 0, failed: 0, startedAt: started, finishedAt: started },
          description: `${cityName} (Hindi: [dʒɛsəlmɛr]; lit. 'golden') is a city in Rajasthan.`,
        },
      });
      const before = await request(app.getHttpServer()).get(`/api/v1/destinations/${newId}`).expect(200);
      expect(before.body.data.placesStatus.done).toBe(false);

      const fill = await request(app.getHttpServer()).post(`/api/v1/destinations/${newId}/auto-fill`).expect(200);
      // The 6 popular places are already there, so nothing new.
      expect(fill.body.data).toEqual({ added: 0, skipped: 0, failed: 0, remaining: 0, done: true });
      const after = await request(app.getHttpServer()).get(`/api/v1/destinations/${newId}`).expect(200);
      expect(after.body.data.description).toBe(`${cityName} is a city in Rajasthan.`);
      expect(after.body.data.placesStatus.done).toBe(true);
      const names = after.body.data.relatedPlaces.map((p: any) => p.name);
      expect(names).toHaveLength(8);
      expect(names).toEqual(expect.arrayContaining([`E2E Old edited ${runId}`, `E2E Old saved ${runId}`]));
      expect(names).not.toContain(`E2E Old random ${runId}`);
      // Hidden, not deleted: back to Draft, so admin can publish it again.
      const hidden = await connection.collection('places').findOne({ _id: extra.random as any });
      expect(hidden?.publishState).toBe('DRAFT');
    });

    it('With a travel guide, its places come first: map places, streets found by name, and guide-only places', async () => {
      guideText = [
        '== See ==',
        `* {{see | name=${sightName(3)} | lat=26.913 | long=70.9 | content=On the map, but not well known.}}`,
        `* {{see | name=Lake Walk ${runId} | lat= | long= | content=A street, so not among the sights on the map.}}`,
        `* {{see | name=Sunset Point ${runId} | lat=26.95 | long=70.95 | content=Not on the map at all.}}`,
        '* {{see | name=Far Away Fort | lat=28.5 | long=75.5 }}',
        '== Do ==',
        '* {{do | name=Desert Camel Tours | lat=26.91 | long=70.91 }}',
        '== Sleep ==',
        '* {{sleep | name=Some Hotel | lat=26.91 | long=70.91 }}',
      ].join('\n');
      app.get(PlaceLookupService).clearCache();
      const started = new Date(Date.now() - 3_600_000);
      await connection.collection('destinations').updateOne({ _id: newId as any }, {
        $set: { autoFill: { v: 3, pending: [], added: 0, skipped: 0, failed: 0, startedAt: started, finishedAt: started } },
      });

      const fill = await request(app.getHttpServer()).post(`/api/v1/destinations/${newId}/auto-fill`).expect(200);
      expect(fill.body.data).toEqual({ added: 3, skipped: 0, failed: 0, remaining: 0, done: true });
      const after = await request(app.getHttpServer()).get(`/api/v1/destinations/${newId}`).expect(200);
      const names = after.body.data.relatedPlaces.map((p: any) => p.name);
      // The guide's 3, the map's 4 in 3+ languages, and the two the team or users kept.
      expect(names).toHaveLength(9);
      expect(names).toEqual(expect.arrayContaining([sightName(3), `Lake Walk ${runId}`, `Sunset Point ${runId}`, ...[0, 2, 10, 20].map(sightName)]));
      // The less known map places (1 and 11) aren't needed now: hidden as Draft.
      expect(names).not.toContain(sightName(1));
      expect(names).not.toContain(sightName(11));
      expect(names.join()).not.toMatch(/Far Away Fort|Camel Tours|Some Hotel/);
      const sunset = await connection.collection('places').findOne({ destinationId: newId, name: `Sunset Point ${runId}` });
      expect(sunset).toMatchObject({ provider: 'wikivoyage', providerPlaceId: `wikivoyage:sunset-point-${runId}`, category: 'NATURE_PARK', publishState: 'PUBLISHED' });
      const walk = await connection.collection('places').findOne({ destinationId: newId, name: `Lake Walk ${runId}` });
      expect(walk).toMatchObject({ provider: 'geoapify', providerPlaceId: 'e2e-lake-walk' });
    });

    it('A phone code is refused as a country code', async () => {
      const bad = await request(app.getHttpServer())
        .post('/api/v1/admin/destinations')
        .set(admin())
        .send({ name: 'E2E Bad Country', slug: `e2e-goa-${runId}-bad-country`, type: 'CITY', countryCode: '91', latitude: 1, longitude: 1, timezone: 'Asia/Kolkata', localCurrency: 'INR' })
        .expect(400);
      expect(JSON.stringify(bad.body)).toContain('2-letter ISO country code');
    });

    it('Admin sees it as auto-added, can mark it reviewed, and can hide it', async () => {
      const list = await request(app.getHttpServer()).get(`/api/v1/admin/destinations?q=${cityName}`).set(admin()).expect(200);
      expect(list.body.data[0]).toMatchObject({ id: newId, autoAdded: true, reviewedAt: null, addedByUserId: null, tripCount: 0 });
      expect(list.body.data[0].autoFill).toMatchObject({ v: 4, added: 3, hidden: 2 });
      expect(list.body.data[0].viewCount).toBeGreaterThanOrEqual(1);

      await request(app.getHttpServer()).post(`/api/v1/admin/destinations/${newId}/review`).set(user()).expect(403);
      const reviewed = await request(app.getHttpServer()).post(`/api/v1/admin/destinations/${newId}/review`).set(admin()).expect(200);
      expect(reviewed.body.data.reviewedAt).toBeTruthy();
      const pubReviewed = await request(app.getHttpServer()).get(`/api/v1/destinations/${newId}`).expect(200);
      expect(pubReviewed.body.data.verified).toBe(true);

      // Hidden by admin: search no longer offers it and picking it is refused.
      await request(app.getHttpServer()).put(`/api/v1/admin/destinations/${newId}`).set(admin()).send({ status: 'INACTIVE' }).expect(200);
      const look = await request(app.getHttpServer()).get(`/api/v1/destinations/lookup?q=${cityName}`).set(user()).expect(200);
      expect(look.body.data.results).toEqual([]);
      await request(app.getHttpServer())
        .post('/api/v1/destinations/discover')
        .set(user())
        .send({ q: cityName, placeId: cityPlaceId })
        .expect(404);
    });
  });

  describe('16. Free Wikipedia photos with credit', () => {
    const admin = () => ({ Authorization: `Bearer ${adminToken}` });
    const editor = () => ({ Authorization: `Bearer ${editorToken}` });
    const user = () => ({ Authorization: `Bearer ${userToken}` });
    const destName = `E2E Photo Town ${runId}`;
    const sightName = `E2E Photo Fort ${runId}`;
    const plainName = `Quiet Corner ${runId}`;
    const thumb = (f: string) => `https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/${f}/1280px-${f}`;
    const wikiCalls: URL[] = [];
    const userAgents: string[] = [];
    let fetchSpy: jest.SpyInstance;
    let destId = '';
    let sightId = '';
    let plainId = '';
    let importedId = '';
    let ownId = '';

    const json = (body: any) => ({ ok: true, status: 200, json: async () => body }) as unknown as Response;
    const fileInfo = (file: string) => ({
      query: {
        pages: [{
          title: `File:${file}`,
          imageinfo: [{
            url: `https://upload.wikimedia.org/wikipedia/commons/a/ab/${file}`,
            thumburl: thumb(file),
            width: 3000,
            thumbwidth: 1280,
            descriptionurl: `https://commons.wikimedia.org/wiki/File:${file}`,
            extmetadata: {
              LicenseShortName: { value: 'CC BY-SA 4.0' },
              LicenseUrl: { value: 'https://creativecommons.org/licenses/by-sa/4.0' },
              Artist: { value: '<a href="//commons.wikimedia.org/wiki/User:Jane">Jane Doe</a>' },
              ObjectName: { value: file.replace(/\.jpg$/, '') },
            },
          }],
        }],
      },
    });

    beforeAll(() => {
      app.get(PlaceLookupService).clearCache();
      fetchSpy = jest.spyOn(global, 'fetch').mockImplementation(async (input: any, init: any) => {
        const url = new URL(String(input));
        if (url.host !== 'en.wikipedia.org') throw new Error(`Unexpected fetch in e2e: ${url}`);
        wikiCalls.push(url);
        userAgents.push(String(init?.headers?.['User-Agent'] || ''));
        const titles = url.searchParams.get('titles') || '';
        if (url.searchParams.get('list') === 'geosearch') return json({ query: { geosearch: [{ title: sightName }] } });
        if (titles.startsWith('File:')) return json(fileInfo(titles.slice(5)));
        if (titles === destName) {
          return json({ query: { pages: [{ title: destName, extract: `${destName} is a town.`, pageimage: 'Photo_Town.jpg', fullurl: 'https://en.wikipedia.org/wiki/x' }] } });
        }
        if (titles === sightName) {
          return json({ query: { pages: [{ title: sightName, extract: 'A fort.', pageimage: 'Photo_Fort.jpg', fullurl: 'https://en.wikipedia.org/wiki/y' }] } });
        }
        return json({ query: { pages: [{ missing: true }] } });
      });
    });

    afterAll(() => {
      fetchSpy?.mockRestore();
      app.get(PlaceLookupService).clearCache();
    });

    it('A new destination gets a free Wikipedia photo with its credit', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/v1/admin/destinations')
        .set(admin())
        .send({ name: destName, slug: `e2e-goa-${runId}-photo`, type: 'CITY', countryCode: 'IN', latitude: 24.58, longitude: 73.68, timezone: 'Asia/Kolkata', localCurrency: 'INR' })
        .expect(201);
      destId = res.body.data.id;
      expect(res.body.data.imageUrl).toBe(thumb('Photo_Town.jpg'));
      expect(res.body.data.imageCredit).toEqual({
        text: 'Jane Doe, CC BY-SA 4.0, via Wikimedia Commons',
        source: 'wikipedia',
        sourceUrl: 'https://commons.wikimedia.org/wiki/File:Photo_Town.jpg',
        licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0',
      });
      // Free photos only, at a standard thumbnail width, with a User-Agent Wikimedia accepts.
      expect(wikiCalls.find((u) => u.searchParams.get('prop')?.includes('pageimages'))?.searchParams.get('pilicense')).toBe('free');
      expect(wikiCalls.find((u) => u.searchParams.get('prop') === 'imageinfo')?.searchParams.get('iiurlwidth')).toBe('1280');
      expect(userAgents.every((ua) => ua.startsWith('RouteDeckBot/1.0'))).toBe(true);

      const pub = await request(app.getHttpServer()).get(`/api/v1/destinations/${destId}`).expect(200);
      expect(pub.body.data.imageCredit.text).toContain('Jane Doe');
      expect(pub.body.data).not.toHaveProperty('photoCheckedAt');
    });

    it('Find free photos fills places without photos and credits Commons photos without one', async () => {
      const mk = async (body: any) => {
        const r = await request(app.getHttpServer())
          .post('/api/v1/admin/places')
          .set(admin())
          .send({ destinationId: destId, category: 'TOURIST_ATTRACTION', latitude: 24.58, longitude: 73.68, ...body })
          .expect(201);
        return r.body.data.id as string;
      };
      sightId = await mk({ name: sightName, slug: `e2e-baga-${runId}-photo-fort` });
      plainId = await mk({ name: plainName, slug: `e2e-baga-${runId}-photo-plain` });
      importedId = await mk({ name: `E2E Photo Imported ${runId}`, slug: `e2e-baga-${runId}-photo-imported`, images: ['https://upload.wikimedia.org/wikipedia/commons/c/cd/Old_photo.jpg'] });
      ownId = await mk({ name: `E2E Photo Own ${runId}`, slug: `e2e-baga-${runId}-photo-own`, media: [{ url: 'https://cdn.example.com/own.jpg', credit: '© RouteDeck' }] });

      await request(app.getHttpServer()).post('/api/v1/admin/photos/free').set(user()).send({ destinationId: destId }).expect(403);
      const left = await request(app.getHttpServer()).get(`/api/v1/admin/photos/free?destinationId=${destId}`).set(editor()).expect(200);
      expect(left.body.data.remaining).toBe(3);

      const res = await request(app.getHttpServer()).post('/api/v1/admin/photos/free').set(editor()).send({ destinationId: destId }).expect(200);
      expect(res.body.data).toEqual({ destinationsAdded: 0, placesAdded: 1, creditsAdded: 1, notFound: 1, remaining: 0, done: true });

      const sight = await request(app.getHttpServer()).get(`/api/v1/admin/places/${sightId}`).set(admin()).expect(200);
      expect(sight.body.data.media).toEqual([
        expect.objectContaining({
          url: thumb('Photo_Fort.jpg'),
          credit: 'Jane Doe, CC BY-SA 4.0, via Wikimedia Commons',
          source: 'wikipedia',
          sourceUrl: 'https://commons.wikimedia.org/wiki/File:Photo_Fort.jpg',
          isCover: true,
        }),
      ]);
      expect(sight.body.data.images).toEqual([thumb('Photo_Fort.jpg')]);
      expect(sight.body.data).not.toHaveProperty('photoCheckedAt');

      const imported = await request(app.getHttpServer()).get(`/api/v1/admin/places/${importedId}`).set(admin()).expect(200);
      expect(imported.body.data.media[0]).toMatchObject({ credit: 'Jane Doe, CC BY-SA 4.0, via Wikimedia Commons', sourceUrl: 'https://commons.wikimedia.org/wiki/File:Old photo.jpg' });
      expect(imported.body.data.media[0]).not.toHaveProperty('source'); // still the team's own pick

      const own = await request(app.getHttpServer()).get(`/api/v1/admin/places/${ownId}`).set(admin()).expect(200);
      expect(own.body.data.media).toEqual([expect.objectContaining({ url: 'https://cdn.example.com/own.jpg', credit: '© RouteDeck' })]);
      const plain = await request(app.getHttpServer()).get(`/api/v1/admin/places/${plainId}`).set(admin()).expect(200);
      expect(plain.body.data).not.toHaveProperty('media'); // no photo: the app shows its plain picture

      // Each place is looked at once.
      const again = await request(app.getHttpServer()).post('/api/v1/admin/photos/free').set(admin()).send({ destinationId: destId }).expect(200);
      expect(again.body.data).toEqual({ destinationsAdded: 0, placesAdded: 0, creditsAdded: 0, notFound: 0, remaining: 0, done: true });
    });

    it('The team\'s own photos replace the Wikipedia ones', async () => {
      const sight = await request(app.getHttpServer()).get(`/api/v1/admin/places/${sightId}`).set(admin()).expect(200);
      const wiki = sight.body.data.media[0];
      const saved = await request(app.getHttpServer())
        .put(`/api/v1/admin/places/${sightId}`)
        .set(admin())
        .send({ media: [wiki, { url: 'https://cdn.example.com/fort.jpg', credit: '© RouteDeck', isCover: false }] })
        .expect(200);
      expect(saved.body.data.media).toEqual([{ url: 'https://cdn.example.com/fort.jpg', credit: '© RouteDeck', isCover: true, order: 1 }]);
      expect(saved.body.data.images).toEqual(['https://cdn.example.com/fort.jpg']);

      const dest = await request(app.getHttpServer())
        .put(`/api/v1/admin/destinations/${destId}`)
        .set(admin())
        .send({ imageUrl: 'https://cdn.example.com/town.jpg' })
        .expect(200);
      expect(dest.body.data.imageUrl).toBe('https://cdn.example.com/town.jpg');
      expect(dest.body.data.imageCredit).toBeNull();
      expect(dest.body.data.images).toEqual([]);
    });
  });

  describe('17. App feedback and suggestions', () => {
    it('Users send feedback and see its status; staff filter, count, mark it and every step is audited', async () => {
      const server = app.getHttpServer();
      await request(server).post('/api/v1/feedback').send({ type: 'SUGGESTION', message: 'Add dark mode' }).expect(401);
      await request(server)
        .post('/api/v1/feedback')
        .set('Authorization', `Bearer ${friendToken}`)
        .send({ type: 'WISH', message: 'Add dark mode' })
        .expect(400);
      await request(server)
        .post('/api/v1/feedback')
        .set('Authorization', `Bearer ${friendToken}`)
        .send({ type: 'SUGGESTION', message: '  a ' })
        .expect(400);
      await request(server)
        .post('/api/v1/feedback')
        .set('Authorization', `Bearer ${friendToken}`)
        .send({ type: 'PRAISE', message: 'Love it', rating: 6 })
        .expect(400);

      const summary = () =>
        request(server)
          .get('/api/v1/admin/feedback/summary')
          .set('Authorization', `Bearer ${editorToken}`)
          .expect(200)
          .then((r) => r.body.data);
      const before = await summary();
      expect(Object.keys(before.byType)).toEqual(['SUGGESTION', 'PROBLEM', 'PRAISE', 'OTHER']);
      expect(Object.keys(before.byStatus)).toEqual(['NEW', 'PLANNED', 'DONE', 'DISMISSED']);

      const created = await request(server)
        .post('/api/v1/feedback')
        .set('Authorization', `Bearer ${friendToken}`)
        .send({ type: 'SUGGESTION', message: ' Please add a dark mode ', rating: 4, screen: 'profile', appVersion: '1.0.0 (1)', device: 'Android 15' })
        .expect(201);
      expect(created.body.data).toMatchObject({ type: 'SUGGESTION', message: 'Please add a dark mode', rating: 4, status: 'NEW' });
      expect(created.body.data.adminNote).toBeUndefined();
      const id = created.body.data.id;

      const after = await summary();
      expect(after.byType.SUGGESTION).toBe(before.byType.SUGGESTION + 1);
      expect(after.byStatus.NEW).toBe(before.byStatus.NEW + 1);
      expect(after.rating.count).toBe(before.rating.count + 1);

      const list = await request(server)
        .get('/api/v1/admin/feedback?status=NEW&type=SUGGESTION')
        .set('Authorization', `Bearer ${editorToken}`)
        .expect(200);
      expect(list.body.data.find((f: any) => f.id === id)).toMatchObject({
        userEmail: friendEmail,
        screen: 'profile',
        appVersion: '1.0.0 (1)',
        device: 'Android 15',
      });
      list.body.data.forEach((f: any) => expect(f.type).toBe('SUGGESTION'));

      const planned = await request(server)
        .patch(`/api/v1/admin/feedback/${id}`)
        .set('Authorization', `Bearer ${editorToken}`)
        .send({ status: 'PLANNED', adminNote: 'For February' })
        .expect(200);
      expect(planned.body.data).toMatchObject({ status: 'PLANNED', adminNote: 'For February' });
      expect(planned.body.data.handledBy).toBeTruthy();

      const mine = await request(server).get('/api/v1/feedback/mine').set('Authorization', `Bearer ${friendToken}`).expect(200);
      const own = mine.body.data.find((f: any) => f.id === id);
      expect(own.status).toBe('PLANNED');
      expect(own.adminNote).toBeUndefined();
      const others = await request(server).get('/api/v1/feedback/mine').set('Authorization', `Bearer ${userToken}`).expect(200);
      expect(others.body.data.find((f: any) => f.id === id)).toBeUndefined();

      const reopened = await request(server)
        .patch(`/api/v1/admin/feedback/${id}`)
        .set('Authorization', `Bearer ${editorToken}`)
        .send({ status: 'NEW' })
        .expect(200);
      expect(reopened.body.data).toMatchObject({ status: 'NEW', handledAt: null, handledBy: null });
      await request(server)
        .patch(`/api/v1/admin/feedback/${id}`)
        .set('Authorization', `Bearer ${editorToken}`)
        .send({ status: 'DONE' })
        .expect(200);

      const logs = await request(server)
        .get(`/api/v1/admin/audit-logs?targetType=FEEDBACK&targetId=${id}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);
      expect(logs.body.data.map((l: any) => l.action)).toEqual(
        expect.arrayContaining(['FEEDBACK_PLANNED', 'FEEDBACK_NEW', 'FEEDBACK_DONE']),
      );

      await request(server).get('/api/v1/admin/feedback').set('Authorization', `Bearer ${userToken}`).expect(403);
      await request(server)
        .patch(`/api/v1/admin/feedback/${id}`)
        .set('Authorization', `Bearer ${editorToken}`)
        .send({ status: 'FIXED' })
        .expect(400);
      await request(server)
        .patch('/api/v1/admin/feedback/no-such-id')
        .set('Authorization', `Bearer ${editorToken}`)
        .send({ status: 'DONE' })
        .expect(404);
    });

    it('A user can send at most 5 messages an hour', async () => {
      const server = app.getHttpServer();
      const send = () =>
        request(server)
          .post('/api/v1/feedback')
          .set('Authorization', `Bearer ${userToken}`)
          .send({ type: 'OTHER', message: 'Just testing the limit' });
      const mine = await request(server).get('/api/v1/feedback/mine').set('Authorization', `Bearer ${userToken}`).expect(200);
      for (let i = mine.body.meta.total; i < 5; i++) await send().expect(201);
      const limited = await send().expect(429);
      expect(limited.body.error?.code ?? limited.body.code).toBe('RATE_LIMITED');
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
