import { ValidationPipe } from '@nestjs/common';
import { NestExpressApplication } from '@nestjs/platform-express';
import { Test, TestingModule } from '@nestjs/testing';
import { getConnectionToken } from '@nestjs/mongoose';
import { Connection } from 'mongoose';
import request = require('supertest');
import { AppModule } from '../src/app.module';
import { DELETED_USER_ID } from '../src/modules/auth/account-purge.service';

/** Erasing deleted accounts after the 30-day window, started by Vercel Cron. */
describe('Account purge (MongoDB)', () => {
  let app: NestExpressApplication;
  let db: Connection;
  const runId = Date.now();
  const password = 'StrongPassword@123';
  const aliceEmail = `purge.alice.${runId}@routedeck.test`;
  const bobEmail = `purge.bob.${runId}@routedeck.test`;
  const carolEmail = `purge.carol.${runId}@routedeck.test`;
  const secret = `cronsecret${runId}`;
  const ids = {
    solo: `purge-solo-${runId}`,
    shared: `purge-shared-${runId}`,
    bobTrip: `purge-bobtrip-${runId}`,
  };
  let alice = { id: '', token: '' };
  let bob = { id: '', token: '' };
  let carol = { id: '', token: '' };
  const previousSecret = process.env.CRON_SECRET;

  const register = async (email: string, name: string) => {
    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({ email, password, displayName: name })
      .expect(201);
    return { id: res.body.data.user.id as string, token: res.body.data.accessToken as string };
  };
  const deleteAccount = (token: string) =>
    request(app.getHttpServer())
      .delete('/api/v1/auth/account')
      .set('Authorization', `Bearer ${token}`)
      .send({ currentPassword: password, confirmation: true })
      .expect(200);
  const backdate = (userId: string, days: number) =>
    db.collection('users').updateOne(
      { _id: userId as any },
      { $set: { deletedAt: new Date(Date.now() - days * 24 * 60 * 60 * 1000) } },
    );
  const runCron = (auth?: string) => {
    const req = request(app.getHttpServer()).get('/api/v1/internal/cron/purge-accounts');
    return auth ? req.set('Authorization', auth) : req;
  };
  const count = (collection: string, filter: Record<string, unknown>) =>
    db.collection(collection).countDocuments(filter as any);

  beforeAll(async () => {
    process.env.CRON_SECRET = secret;
    const moduleFixture: TestingModule = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.init();
    db = app.get<Connection>(getConnectionToken());

    alice = await register(aliceEmail, 'Alice');
    bob = await register(bobEmail, 'Bob');
    carol = await register(carolEmail, 'Carol');

    const now = new Date();
    const trip = (id: string, ownerId: string) => ({
      _id: id, ownerId, name: id, destinationId: 'x', startDate: now, endDate: now, deletedAt: null,
    });
    await db.collection('trips').insertMany([
      trip(ids.solo, alice.id), trip(ids.shared, alice.id), trip(ids.bobTrip, bob.id),
    ] as any[]);
    await db.collection('trip_members').insertMany([
      { _id: `${runId}-m1`, tripId: ids.solo, userId: alice.id, role: 'OWNER', joinedAt: now },
      { _id: `${runId}-m2`, tripId: ids.shared, userId: alice.id, role: 'OWNER', joinedAt: now },
      { _id: `${runId}-m3`, tripId: ids.shared, userId: bob.id, role: 'EDITOR', joinedAt: now, invitedBy: alice.id },
      { _id: `${runId}-m4`, tripId: ids.bobTrip, userId: bob.id, role: 'OWNER', joinedAt: now },
      { _id: `${runId}-m5`, tripId: ids.bobTrip, userId: alice.id, role: 'VIEWER', joinedAt: now },
    ] as any[]);
    await db.collection('itinerary_days').insertOne({ _id: `${runId}-d1`, tripId: ids.solo, dayNumber: 1 } as any);
    await db.collection('itinerary_items').insertOne({ _id: `${runId}-i1`, tripId: ids.solo, dayId: `${runId}-d1` } as any);
    await db.collection('trip_notes').insertMany([
      { _id: `${runId}-n1`, tripId: ids.solo, authorId: alice.id, title: 'solo', content: 'x', visibility: 'SHARED' },
      { _id: `${runId}-n2`, tripId: ids.bobTrip, authorId: alice.id, title: 'shared', content: 'x', visibility: 'SHARED' },
      { _id: `${runId}-n3`, tripId: ids.bobTrip, authorId: alice.id, title: 'private', content: 'x', visibility: 'PRIVATE' },
    ] as any[]);
    await db.collection('trip_expenses').insertMany([
      { _id: `${runId}-e1`, tripId: ids.solo, title: 'a', amount: 1, currency: 'INR', paidBy: alice.id, createdBy: alice.id },
      { _id: `${runId}-e2`, tripId: ids.bobTrip, title: 'b', amount: 2, currency: 'INR', paidBy: alice.id, createdBy: alice.id },
    ] as any[]);
    await db.collection('trip_invitations').insertMany([
      { _id: `${runId}-v1`, tripId: ids.bobTrip, email: aliceEmail, invitedUserId: alice.id, invitedBy: bob.id, role: 'VIEWER' },
      { _id: `${runId}-v2`, tripId: ids.bobTrip, email: `someone.${runId}@routedeck.test`, invitedUserId: null, invitedBy: alice.id, role: 'VIEWER' },
    ] as any[]);
    await db.collection('saved_items').insertOne({ _id: `${runId}-s1`, userId: alice.id, itemType: 'PLACE', itemId: 'p' } as any);
    await db.collection('notifications').insertOne({ _id: `${runId}-no1`, userId: alice.id, title: 't', message: 'm' } as any);
    await db.collection('feedback').insertOne({ _id: `${runId}-f1`, userId: alice.id, type: 'IDEA', message: 'hi' } as any);
    await db.collection('place_reports').insertOne({ _id: `${runId}-r1`, userId: alice.id, placeId: 'p', type: 'OTHER' } as any);
    await db.collection('media_files').insertOne({
      _id: `${runId}-mf1`, uploadedBy: alice.id, purpose: 'PROFILE', contentType: 'image/png', size: 1, width: 1, height: 1, data: Buffer.from('x'),
    } as any);
  });

  afterAll(async () => {
    process.env.CRON_SECRET = previousSecret;
    if (db?.readyState === 1) {
      const like = { $regex: `${runId}` };
      await Promise.all([
        db.collection('users').deleteMany({ email: { $in: [aliceEmail, bobEmail, carolEmail] } }),
        db.collection('user_preferences').deleteMany({ userId: { $in: [alice.id, bob.id, carol.id] } }),
        db.collection('refresh_tokens').deleteMany({ userId: { $in: [alice.id, bob.id, carol.id] } }),
        ...['trips', 'trip_members', 'itinerary_days', 'itinerary_items', 'trip_notes', 'trip_expenses',
          'trip_invitations', 'saved_items', 'notifications', 'feedback',
          'place_reports', 'media_files'].map((c) => db.collection(c).deleteMany({ _id: like } as any)),
      ]);
    }
    await app?.close();
  });

  it('refuses calls without the right CRON_SECRET', async () => {
    await runCron().expect(401);
    await runCron('Bearer wrong').expect(401);
    await runCron(secret).expect(401);
  });

  it('keeps accounts that are still inside the 30-day window', async () => {
    await deleteAccount(carol.token);
    await backdate(carol.id, 29);
    await runCron(`Bearer ${secret}`).expect(200);
    expect(await count('users', { _id: carol.id })).toBe(1);
  });

  it('erases an account deleted more than 30 days ago, as the deletion page says', async () => {
    await deleteAccount(alice.token);
    await backdate(alice.id, 31);
    const res = await runCron(`Bearer ${secret}`).expect(200);
    expect(res.body.data.purged).toBeGreaterThanOrEqual(1);

    // Account and personal data gone.
    expect(await count('users', { _id: alice.id })).toBe(0);
    for (const c of ['saved_items', 'user_preferences', 'notifications', 'refresh_tokens', 'trip_members']) {
      expect(await count(c, { userId: alice.id })).toBe(0);
    }
    expect(await count('media_files', { uploadedBy: alice.id })).toBe(0);
    expect(await count('user_preferences', { userId: bob.id })).toBe(1);

    // Solo trip erased with everything in it.
    expect(await count('trips', { _id: ids.solo })).toBe(0);
    expect(await count('itinerary_days', { tripId: ids.solo })).toBe(0);
    expect(await count('itinerary_items', { tripId: ids.solo })).toBe(0);
    expect(await count('trip_notes', { tripId: ids.solo })).toBe(0);
    expect(await count('trip_expenses', { tripId: ids.solo })).toBe(0);

    // Shared trip handed to Bob.
    const shared: any = await db.collection('trips').findOne({ _id: ids.shared } as any);
    expect(shared.ownerId).toBe(bob.id);
    const bobMember: any = await db.collection('trip_members').findOne({ tripId: ids.shared, userId: bob.id });
    expect(bobMember.role).toBe('OWNER');
    expect(bobMember.invitedBy).toBeNull();

    // Bob's trip keeps Alice's shared work without her id; her private note and invite are gone.
    expect(await count('trip_notes', { _id: `${runId}-n3` })).toBe(0);
    const note: any = await db.collection('trip_notes').findOne({ _id: `${runId}-n2` } as any);
    expect(note.authorId).toBe(DELETED_USER_ID);
    const expense: any = await db.collection('trip_expenses').findOne({ _id: `${runId}-e2` } as any);
    expect([expense.paidBy, expense.createdBy]).toEqual([DELETED_USER_ID, DELETED_USER_ID]);
    expect(await count('trip_invitations', { _id: `${runId}-v1` })).toBe(0);
    const sentInvite: any = await db.collection('trip_invitations').findOne({ _id: `${runId}-v2` } as any);
    expect(sentInvite.invitedBy).toBe(DELETED_USER_ID);

    // Feedback and reports kept, not linked to her.
    expect((await db.collection('feedback').findOne({ _id: `${runId}-f1` } as any))?.userId).toBe(DELETED_USER_ID);
    expect((await db.collection('place_reports').findOne({ _id: `${runId}-r1` } as any))?.userId).toBe(DELETED_USER_ID);

    // Bob and Carol untouched; a second run is harmless.
    expect(await count('users', { _id: { $in: [bob.id, carol.id] } })).toBe(2);
    await runCron(`Bearer ${secret}`).expect(200);
  });

  it('a reactivated account is never erased', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/auth/reactivate')
      .send({ email: carolEmail, password })
      .expect(200);
    await db.collection('users').updateOne(
      { _id: carol.id as any },
      { $set: { deletedAt: new Date(Date.now() - 40 * 24 * 60 * 60 * 1000) } },
    );
    await runCron(`Bearer ${secret}`).expect(200);
    expect(await count('users', { _id: carol.id })).toBe(1);
  });
});
