import { describe, test, expect } from 'vitest';
import { MatterRepo } from './matter_repo.js';

describe('getMatters', () => {
  test('should return an array of matters', async () => {
    const repo = new MatterRepo();
    const { matters, total } = await repo.getMatters({ page: 1, limit: 10 });
    expect(matters).toBeInstanceOf(Array);
    expect(total).toBeGreaterThan(0);
  });

  test('should allow sorting by created_at', async () => {
    const repo = new MatterRepo();
    const { matters, total } = await repo.getMatters({ page: 1, limit: 10, sortBy: 'created_at', sortOrder: 'desc' });
    // TODO assert ordering
  });

  test('should allow sorting by updated_at', async () => {
    const repo = new MatterRepo();
    const { matters, total } = await repo.getMatters({ page: 1, limit: 10, sortBy: 'updated_at', sortOrder: 'desc' });
    // TODO assert ordering
  });

  test('should allow sorting by cycle_time', async () => {
    const repo = new MatterRepo();
    const { matters, total } = await repo.getMatters({ page: 1, limit: 10, sortBy: 'cycle_time', sortOrder: 'desc' });
    // TODO assert ordering
  });
});
