import { config } from '../../../utils/config.js';
import { SLAStatus, CycleTime } from '../../types.js';
import { MatterRepo } from '../repo/matter_repo.js';

/**
 * CycleTimeService - Calculate resolution times and SLA status for matters
 * 
 * TODO: Implement this service to:
 * 1. Calculate resolution time from "To Do" → "Done" status transitions
 * 2. Determine SLA status based on resolution time vs threshold
 * 3. Format durations in human-readable format (e.g., "2h 30m", "3d 5h")
 * 
 * Requirements:
 * - Query ticketing_cycle_time_histories table
 * - Join with status groups to identify "To Do", "In Progress", "Done" statuses
 * - Calculate time between first transition and "Done" transition
 * - For in-progress matters, calculate time from first transition to now
 * - Compare against SLA_THRESHOLD_HOURS (default: 8 hours)
 * 
 * SLA Status Logic:
 * - "In Progress": Matter not yet in "Done" status
 * - "Met": Resolved within threshold (≤ 8 hours)
 * - "Breached": Resolved after threshold (> 8 hours)
 * 
 * Consider:
 * - Performance for 10,000+ matters
 * - Caching strategies for high load
 * - Database query optimization
 */

const SECONDS_IN_MS = 1000;
const MINUTES_IN_MS = SECONDS_IN_MS * 60;
const HOURS_IN_MS = MINUTES_IN_MS * 60;
const DAY_IN_MS = HOURS_IN_MS * 24;

export class CycleTimeService {
  private _slaThresholdMs: number;
  private _repo: MatterRepo;

  public readonly SLAStatus: Record<string, SLAStatus> = {
    IN_PROGRESS: 'In Progress',
    MET: 'Met',
    BREACHED: 'Breached',
    NA: 'N/A',
  };

  constructor({repo}: {repo: MatterRepo}) {
    this._repo = repo;
    this._slaThresholdMs = config.SLA_THRESHOLD_HOURS * HOURS_IN_MS;
  }

  async calculateCycleTimeAndSLA(ticketId: string): Promise<{ cycleTime: CycleTime; sla: SLAStatus }> {
    const { startedAt, completedAt } = await this._repo.getCycleDatetimes(ticketId);
    const completedAtOrNow = completedAt || new Date();
    const resolutionTimeMs = startedAt && completedAtOrNow ? completedAtOrNow.getTime() - startedAt.getTime() : null;
    const isInProgress = startedAt && !completedAt ? true : false;
    const resolutionTimeFormatted = this._formatDuration(resolutionTimeMs, isInProgress);
    const sla = this._calculateSLAStatus(resolutionTimeMs, isInProgress);

    return {
      cycleTime: {
        resolutionTimeMs,
        resolutionTimeFormatted,
        isInProgress,
        startedAt,
        completedAt,
      },
      sla
    };
  }

  private _formatDuration(durationMs: number | null, isInProgress: boolean): string {
    if (!durationMs) {
      return this.SLAStatus.N_A;
    }
    const days = Math.floor(durationMs / DAY_IN_MS);
    const hours = Math.floor((durationMs % DAY_IN_MS) / HOURS_IN_MS);
    const minutes = Math.floor((durationMs % HOURS_IN_MS) / MINUTES_IN_MS);
    const seconds = Math.floor((durationMs % MINUTES_IN_MS) / SECONDS_IN_MS);

    if (days > 0) {
      return `${days}d ${hours}h`;
    }
    if (hours > 0) {
      return `${hours}h ${minutes}m`;
    }
    if (minutes > 0) {
      return `${minutes}m ${seconds}s`;
    }
    return `${seconds}s`;
  }

  private _calculateSLAStatus(resolutionTimeMs: number | null, isInProgress: boolean): SLAStatus {
    if (isInProgress) {
      return this.SLAStatus.IN_PROGRESS;
    }
    if (resolutionTimeMs && resolutionTimeMs < this._slaThresholdMs) {
      return this.SLAStatus.MET;
    }
    if (resolutionTimeMs && resolutionTimeMs >= this._slaThresholdMs) {
      return this.SLAStatus.BREACHED;
    }
    return this.SLAStatus.NA;
  }
}

export default CycleTimeService;

