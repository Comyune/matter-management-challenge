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

test('allows searching by relational fields', async () => {
  const response = await supertest(app).get('/api/v1/matters?page=1&limit=1&search=Critical');
  expect(response.status).toBe(200);
  const matter = response.body.data[0];
  expect(matter.fields.Priority.displayValue).toBe('Critical');
});

test('allows searching by user names', async () => {
  const response = await supertest(app).get('/api/v1/matters?page=1&limit=1&search=Mike%20Johnson');
  expect(response.status).toBe(200);
  const matter = response.body.data[0];
  expect(matter.fields['Assigned To'].displayValue).toBe('Mike Johnson');
});

test('allows sorting by cycle time', async () => {
  const response = await supertest(app).get('/api/v1/matters?page=1&limit=2&sortBy=cycle_time&sortOrder=asc');
  expect(response.status).toBe(200);
  const firstMatter = response.body.data[0];
  const secondMatter = response.body.data[1];
  expect(firstMatter.cycleTime.resolutionTimeMs).toBeLessThanOrEqual(secondMatter.cycleTime.resolutionTimeMs);
});
