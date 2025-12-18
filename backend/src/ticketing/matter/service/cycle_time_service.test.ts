import { expect, test, vi } from 'vitest';
import { CycleTimeService } from './cycle_time_service';
import { MatterRepo } from '../repo/matter_repo.js';

const DAY_IN_MS = 24 * 60 * 60 * 1000;
const DUMMY_TICKET_ID = 'DUMMY_TICKET_ID';

test('should return the cycle time and sla for a matter', async () => {
  const repo = new MatterRepo();
  const spyOnGetCycleDatetimes = vi.spyOn(repo, 'getCycleDatetimes');

  spyOnGetCycleDatetimes.mockResolvedValue({
    startedAt: new Date('2025-01-01'),
    completedAt: new Date('2025-01-02'),
  });

  const cycleTimeService = new CycleTimeService({repo});
  const { cycleTime, sla } = await cycleTimeService.calculateCycleTimeAndSLA(DUMMY_TICKET_ID);

  expect(cycleTime.resolutionTimeMs).toBe(DAY_IN_MS);
  expect(cycleTime.resolutionTimeFormatted).toBe('1d 0h');
  expect(sla).toBe(cycleTimeService.SLAStatus.BREACHED);
});
