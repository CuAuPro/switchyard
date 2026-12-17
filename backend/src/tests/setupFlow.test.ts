import express from 'express';
import request from 'supertest';
import { closeDatabase, initializeDatabase } from '../db/database.js';
import { errorHandler } from '../middleware/errorHandler.js';
import authRoutes from '../routes/authRoutes.js';
import setupRoutes from '../routes/setupRoutes.js';

const app = express();
app.use(express.json());
app.use('/setup', setupRoutes);
app.use('/auth', authRoutes);
app.use(errorHandler);

describe('setup flow', () => {
  beforeEach(() => initializeDatabase(':memory:'));
  afterEach(closeDatabase);

  it('creates only one admin across concurrent setup requests and signs that user in', async () => {
    await request(app).get('/setup/status').expect(200, { initialized: false });
    const accounts = [
      { name: 'First Admin', email: 'first@example.test', password: 'Switchyard!123' },
      { name: 'Second Admin', email: 'second@example.test', password: 'Switchyard!456' },
    ];
    const responses = await Promise.all(accounts.map((account) =>
      request(app).post('/setup/initialize').send(account),
    ));
    expect(responses.map((response) => response.status).sort()).toEqual([201, 409]);
    const admin = accounts[responses.findIndex((response) => response.status === 201)];
    await request(app).get('/setup/status').expect(200, { initialized: true });
    const session = await request(app).post('/auth/login').send({
      email: admin.email,
      password: admin.password,
    }).expect(200);
    expect(session.body).toMatchObject({ name: admin.name, role: 'admin' });
    const profile = await request(app).get('/auth/me').set('Authorization', `Bearer ${session.body.token}`).expect(200);
    expect(profile.body).toEqual({ id: expect.any(String), email: admin.email, name: admin.name, role: 'admin' });
  });
});
