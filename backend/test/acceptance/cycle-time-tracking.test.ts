import { expect, test } from 'vitest';
import supertest from 'supertest';
import { app } from '../../src/app';

test('exposes the cycle time tracking on the GET /matters endpoint', async () => {
  const response = await supertest(app).get('/api/v1/matters?page=1&limit=1');
  expect(response.status).toBe(200);

  const cycleTime = response.body.data[0].cycleTime;
  expect(cycleTime).toBeInstanceOf(Object);
  expect(cycleTime.resolutionTimeFormatted).toBeTypeOf('string');
  expect(cycleTime.resolutionTimeMs).toBeTypeOf('number');
  expect(cycleTime.isInProgress).toBeTypeOf('boolean');
  expect(cycleTime.startedAt).toBeTypeOf('string');
  expect(cycleTime.completedAt).toBeTypeOf('string');
});
