import { describe, test, expect } from 'vitest';
import { MatterRepo } from './matter_repo.js';
import { Matter, UserValue, CurrencyValue, StatusValue } from '../../types.js';

/**
 * MatterRepo Tests
 * Requires the database to be seeded with the test data.
 */

const TOTAL_SEEDS = 10000;
type sortable = number | string | Date | boolean | StatusValue | UserValue | CurrencyValue | null | undefined;

function expectSorting(matters: Matter[], callback: (matter: Matter) => sortable) {
  const result = matters.every((matter, index) => {
    if (index === 0) {
      return true;
    }

    const previousMatter = matters[index - 1];
    const previousValue = callback(previousMatter);
    const currentValue = callback(matter);
    if (!previousValue || !currentValue) {
      throw new Error('Sortable value is null or undefined');
    }
    return previousValue <= currentValue;
  });

  expect(result, 'Matters are sorted correctly').toBe(true);
}

function isUserValue(value: unknown): value is UserValue {
  return value !== null && typeof value === 'object' && 'displayName' in value;
}

function isCurrencyValue(value: unknown): value is CurrencyValue {
  return value !== null && typeof value === 'object' && 'amount' in value;
}

function isStatusValue(value: unknown): value is StatusValue {
  return value !== null && typeof value === 'object' && 'groupName' in value;
}

describe('getMatters', () => {
  const repo = new MatterRepo();

  test('returns an array of matters', async () => {
    const { matters, total } = await repo.getMatters({ page: 1, limit: 10 });
    expect(matters).toBeInstanceOf(Array);
    expect(matters.length).toEqual(10);
    expect(total).toEqual(TOTAL_SEEDS);
  });

  test('can change page size', async () => {
    const { matters } = await repo.getMatters({ page: 1, limit: 5 });
    expect(matters.length).toEqual(5);
  });

  test('can search by text', async () => {
    const { matters, total } = await repo.getMatters({ page: 1, limit: 10, search: 'Met' });
    expect(matters.length).toEqual(10);
    expect(total).toBeGreaterThan(10);
  });

  test('can change pages', async () => {
    const { matters } = await repo.getMatters({ page: 1, limit: 3 });
    expect(matters.length).toEqual(3);
    const { matters: matters2 } = await repo.getMatters({ page: 2, limit: 3 });
    expect(matters2.length).toEqual(3);
    expect(matters2[0].id).not.toEqual(matters[0].id);
  });

  test('returns empty array when going past the total number of pages', async () => {
    const { matters } = await repo.getMatters({ page: 1000, limit: 100 });
    expect(matters.length).toEqual(0);
  });

  describe('sorting', () => {
    test('can sort by descending order', async () => {
      const { matters } = await repo.getMatters({ page: 1, limit: 10, sortBy: 'created_at', sortOrder: 'desc' });
      expect(matters.length).toEqual(10);
      expectSorting(matters, (matter) => -new Date(matter.createdAt).getTime());
    });

    test('can sort by created_at', async () => {
      const { matters } = await repo.getMatters({ page: 1, limit: 10, sortBy: 'created_at', sortOrder: 'asc' });
      expect(matters.length).toEqual(10);
      expectSorting(matters, (matter) => matter.createdAt);
    });

    test('will fallback to created_at if the sortBy is not supported', async () => {
      const { matters } = await repo.getMatters({ page: 1, limit: 10, sortBy: 'bogus', sortOrder: 'asc' });
      expect(matters.length).toEqual(10);
      expectSorting(matters, (matter) => matter.createdAt);
    });

    test('can sort by updated_at', async () => {
      const { matters } = await repo.getMatters({ page: 1, limit: 10, sortBy: 'updated_at', sortOrder: 'asc' });
      expect(matters.length).toEqual(10);
      expectSorting(matters, (matter) => matter.updatedAt);
    });

    test('can sort by Case Number', async () => {
      const { matters } = await repo.getMatters({ page: 1, limit: 10, sortBy: 'Case Number', sortOrder: 'asc' });
      expect(matters.length).toEqual(10);
      expectSorting(matters, (matter) => matter.fields['Case Number']?.value ?? null);
    });

    test('can sort by Subject', async () => {
      const { matters } = await repo.getMatters({ page: 1, limit: 10, sortBy: 'subject', sortOrder: 'asc' });
      expect(matters.length).toEqual(10);
      expectSorting(matters, (matter) => matter.fields['subject']?.value ?? null);
    });

    test('can sort by Priority', async () => {
      const { matters } = await repo.getMatters({ page: 1, limit: 10, sortBy: 'Priority', sortOrder: 'asc' });
      expect(matters.length).toEqual(10);
      expectSorting(matters, (matter) => matter.fields['Priority']?.value ?? null);
    });

    test('can sort by Due Date', async () => {
      const { matters } = await repo.getMatters({ page: 1, limit: 10, sortBy: 'Due Date', sortOrder: 'asc' });
      expect(matters.length).toEqual(10);
      expectSorting(matters, (matter) => matter.fields['Due Date']?.value ?? null);
    });

    test('can sort by Status', async () => {
      const { matters } = await repo.getMatters({ page: 1, limit: 10, sortBy: 'Status', sortOrder: 'asc' });
      expect(matters.length).toEqual(10);
      expectSorting(matters, (matter) => {
        const status = matter.fields['Status']?.value;
        if (isStatusValue(status)) {
          return status.groupName;
        }
        return null;
      });
    });

    test('can sort by Assigned To (User)', async () => {
      const { matters } = await repo.getMatters({ page: 1, limit: 10, sortBy: 'Assigned To', sortOrder: 'asc' });
      expect(matters.length).toEqual(10);
      expectSorting(matters, (matter) => {
        const assignedTo = matter.fields['Assigned To']?.value;
        if (isUserValue(assignedTo)) {
          return assignedTo.displayName
        }
        return null;
      });
    });

    test('can sort by Contract Value', async () => {
      const { matters } = await repo.getMatters({ page: 1, limit: 10, sortBy: 'Contract Value', sortOrder: 'asc' });
      expect(matters.length).toEqual(10);
      expectSorting(matters, (matter) => {
        const contractValue = matter.fields['Contract Value']?.value;
        if (isCurrencyValue(contractValue)) {
          return contractValue.amount;
        }
        return null;
      });
    });

    test('can sort by Urgent', async () => {
      const { matters } = await repo.getMatters({ page: 1, limit: 10, sortBy: 'Urgent', sortOrder: 'asc' });
      expect(matters.length).toEqual(10);
      expectSorting(matters, (matter) => matter.fields['Urgent']?.value ?? null);
    });

    test('can sort by cycle_time (and therefore SLA)', async () => {
      const { matters } = await repo.getMatters({ page: 1, limit: 10, sortBy: 'cycle_time', sortOrder: 'asc' });
      expect(matters.length).toEqual(10);
      expectSorting(matters, (matter) => matter.cycleTime?.resolutionTimeMs ?? 0);

      const { matters: slaMatters } = await repo.getMatters({ page: 1, limit: 10, sortBy: 'sla', sortOrder: 'asc' });
      expect(slaMatters.length).toEqual(10);
      expectSorting(slaMatters, (matter) => matter.cycleTime?.resolutionTimeMs ?? 0);
    });
  });
});
