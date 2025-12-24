import pool from '../../../db/pool.js';
import { Matter, MatterListParams, FieldValue, UserValue, CurrencyValue, StatusValue, CycleTime } from '../../types.js';
import logger from '../../../utils/logger.js';
import { escapeLiteral, PoolClient } from 'pg';

export type SortOrder = 'asc' | 'desc';
export enum SLAStatus {
  IN_PROGRESS = 'In Progress',
  MET = 'Met',
  BREACHED = 'Breached',
  NA = 'N/A',
}
export type MatterRow = {
  id: string;
  board_id: string;
  created_at: Date;
  updated_at: Date;
  _cycle_started_at: Date | null;
  _cycle_completed_at: Date | null;
  _cycle_sla_status: string | null;
  _search_text: string | null;
  _ordering_value: unknown;
}

export class MatterRepo {
  /**
   * Get paginated list of matters with search and sorting
   * 
   * TODO: Implement search functionality
   * - Search across text, number, and other field types
   * - Use PostgreSQL pg_trgm extension for fuzzy matching
   * - Consider performance with proper indexing
   * - Support searching cycle times and SLA statuses
   * 
   * Search Requirements:
   * - Text fields: Use ILIKE with pg_trgm indexes
   * - Number fields: Convert to text for search
   * - Status fields: Search by label
   * - User fields: Search by name
   * - Consider debouncing on frontend (already implemented)
   * 
   * Performance Considerations for 10× Load:
   * - Add GIN indexes on searchable columns
   * - Consider Elasticsearch for advanced search at scale
   * - Implement query result caching
   * - Use connection pooling effectively
   */
  async getMatters(params: MatterListParams) {
    const { page = 1, limit = 25, sortBy = 'created_at', sortOrder = 'desc', search = '' } = params;
    const offset = (page - 1) * limit;

    const client = await pool.connect();

    try {
      let searchCondition = '';
      if (search?.length > 0) {
        searchCondition = `AND tt._search_text ILIKE ${escapeLiteral(`%${search.trim()}%`)}`;
      }

      const queryParams: (string | number)[] = [];
      const orderJoinClause = await this.generateOrderJoinClause(client, sortBy);

      // Get total count
      const countQuery = `
        SELECT COUNT(tt.id) as total
        FROM ticketing_ticket AS tt
        WHERE 1=1 ${searchCondition}
      `;

      const countResult = await client.query(countQuery, queryParams);
      const order = sortOrder.toUpperCase() === 'ASC' ? 'ASC' : 'DESC';
      const total = parseInt(countResult.rows[0].total);

      // Get matters
      const mattersQuery = `
        SELECT 
          DISTINCT tt.id, 
          tt.board_id, 
          tt.created_at, 
          tt.updated_at, 
          _cycle_started_at, 
          _cycle_completed_at, 
          _cycle_sla_status,
          ordering.value AS _ordering_value
        FROM ticketing_ticket AS tt
        LEFT JOIN (${orderJoinClause}) AS ordering ON tt.id = ordering.ticket_id
        WHERE 1=1 ${searchCondition}
        ORDER BY ordering.value ${order} NULLS LAST
        LIMIT $1 OFFSET $2
      `;
      
      queryParams.push(limit, offset);
      const mattersResult = await client.query(mattersQuery, queryParams);

      // Get all fields for these matters
      const matters: Matter[] = [];

      for (const matterRow of mattersResult.rows as MatterRow[]) {
        const fields = await this.getMatterFields(client, matterRow.id);
        const cycleTime = this._calculateCycleTime(matterRow);
        
        matters.push({
          id: matterRow.id,
          boardId: matterRow.board_id,
          fields,
          cycleTime,
          sla: this._stringToSLAStatus(matterRow._cycle_sla_status),
          createdAt: matterRow.created_at.toISOString(),
          updatedAt: matterRow.updated_at.toISOString(),
        });
      }

      return { matters, total };
    } finally {
      client.release();
    }
  }

  /**
   * Get a single matter by ID
   */
  async getMatterById(matterId: string): Promise<Matter | null> {
    const client = await pool.connect();

    try {
      const matterResult = await client.query(
        `SELECT id, board_id, created_at, updated_at
         FROM ticketing_ticket
         WHERE id = $1`,
        [matterId],
      );

      if (matterResult.rows.length === 0) {
        return null;
      }

      const matterRow = matterResult.rows[0];
      const fields = await this.getMatterFields(client, matterId);

      return {
        id: matterRow.id,
        boardId: matterRow.board_id,
        fields,
        createdAt: matterRow.created_at,
        updatedAt: matterRow.updated_at,
      };
    } finally {
      client.release();
    }
  }

  /**
   * Get all field values for a matter
   */
  private async getMatterFields(client: PoolClient, ticketId: string): Promise<Record<string, FieldValue>> {
    const fieldsResult = await client.query(
      `SELECT 
        ttfv.id,
        ttfv.ticket_field_id,
        tf.name as field_name,
        tf.field_type,
        ttfv.text_value,
        ttfv.string_value,
        ttfv.number_value,
        ttfv.date_value,
        ttfv.boolean_value,
        ttfv.currency_value,
        ttfv.user_value,
        ttfv.select_reference_value_uuid,
        ttfv.status_reference_value_uuid,
        -- User data
        u.id as user_id,
        u.email as user_email,
        u.first_name as user_first_name,
        u.last_name as user_last_name,
        -- Select option label
        tfo.label as select_option_label,
        -- Status option data
        tfso.label as status_option_label,
        tfsg.name as status_group_name
       FROM ticketing_ticket_field_value ttfv
       JOIN ticketing_fields tf ON ttfv.ticket_field_id = tf.id
       LEFT JOIN users u ON ttfv.user_value = u.id
       LEFT JOIN ticketing_field_options tfo ON ttfv.select_reference_value_uuid = tfo.id
       LEFT JOIN ticketing_field_status_options tfso ON ttfv.status_reference_value_uuid = tfso.id
       LEFT JOIN ticketing_field_status_groups tfsg ON tfso.group_id = tfsg.id
       WHERE ttfv.ticket_id = $1`,
      [ticketId],
    );

    const fields: Record<string, FieldValue> = {};

    for (const row of fieldsResult.rows) {
      let value: string | number | boolean | Date | CurrencyValue | UserValue | StatusValue | null = null;
      let displayValue: string | undefined = undefined;

      switch (row.field_type) {
        case 'text':
          value = row.text_value || row.string_value;
          break;
        case 'number':
          value = row.number_value ? parseFloat(row.number_value) : null;
          displayValue = value !== null ? value.toLocaleString() : undefined;
          break;
        case 'date':
          value = row.date_value;
          displayValue = row.date_value ? new Date(row.date_value).toLocaleDateString() : undefined;
          break;
        case 'boolean':
          value = row.boolean_value;
          displayValue = value ? '✓' : '✗';
          break;
        case 'currency':
          value = row.currency_value as CurrencyValue;
          if (row.currency_value) {
            displayValue = `${(row.currency_value as CurrencyValue).amount.toLocaleString()} ${(row.currency_value as CurrencyValue).currency}`;
          }
          break;
        case 'user':
          if (row.user_id) {
            const userValue: UserValue = {
              id: row.user_id,
              email: row.user_email,
              firstName: row.user_first_name,
              lastName: row.user_last_name,
              displayName: `${row.user_first_name} ${row.user_last_name}`,
            };
            value = userValue;
            displayValue = userValue.displayName;
          }
          break;
        case 'select':
          value = row.select_reference_value_uuid;
          displayValue = row.select_option_label;
          break;
        case 'status':
          value = row.status_reference_value_uuid;
          displayValue = row.status_option_label;
          // Store group name in metadata for SLA calculations
          if (row.status_group_name) {
            value = {
              statusId: row.status_reference_value_uuid,
              groupName: row.status_group_name,
            } as StatusValue;
          }
          break;
      }

      fields[row.field_name] = {
        fieldId: row.ticket_field_id,
        fieldName: row.field_name,
        fieldType: row.field_type,
        value,
        displayValue,
      };
    }

    return fields;
  }

  /**
   * Update a matter's field value
   */
  async updateMatterField(
    matterId: string,
    fieldId: string,
    fieldType: string,
    value: string | number | boolean | Date | CurrencyValue | UserValue | StatusValue | null,
    userId: number,
  ): Promise<void> {
    const client = await pool.connect();

    try {
      await client.query('BEGIN');

      // Determine which column to update based on field type
      let columnName: string;
      let columnValue: string | number | boolean | Date | null = null;

      switch (fieldType) {
        case 'text':
          columnName = 'text_value';
          columnValue = value as string;
          break;
        case 'number':
          columnName = 'number_value';
          columnValue = value as number;
          break;
        case 'date':
          columnName = 'date_value';
          columnValue = value as Date;
          break;
        case 'boolean':
          columnName = 'boolean_value';
          columnValue = value as boolean;
          break;
        case 'currency':
          columnName = 'currency_value';
          columnValue = JSON.stringify(value);
          break;
        case 'user':
          columnName = 'user_value';
          columnValue = value as number;
          break;
        case 'select':
          columnName = 'select_reference_value_uuid';
          columnValue = value as string;
          break;
        case 'status': {
          columnName = 'status_reference_value_uuid';
          columnValue = value as string;
          
          // Track status change in cycle time history
          const currentStatusResult = await client.query(
            `SELECT status_reference_value_uuid 
             FROM ticketing_ticket_field_value 
             WHERE ticket_id = $1 AND ticket_field_id = $2`,
            [matterId, fieldId],
          );
          
          if (currentStatusResult.rows.length > 0) {
            const fromStatusId = currentStatusResult.rows[0].status_reference_value_uuid;
            
            await client.query(
              `INSERT INTO ticketing_cycle_time_histories 
               (ticket_id, status_field_id, from_status_id, to_status_id, transitioned_at)
               VALUES ($1, $2, $3, $4, NOW())`,
              [matterId, fieldId, fromStatusId, value],
            );
          }
          break;
        }
        default:
          throw new Error(`Unsupported field type: ${fieldType}`);
      }

      // Upsert field value
      await client.query(
        `INSERT INTO ticketing_ticket_field_value 
         (ticket_id, ticket_field_id, ${columnName}, created_by, updated_by)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (ticket_id, ticket_field_id)
         DO UPDATE SET ${columnName} = $3, updated_by = $5, updated_at = NOW()`,
        [matterId, fieldId, columnValue, userId, userId],
      );

      // Update matter's updated_at
      await client.query(
        `UPDATE ticketing_ticket SET updated_at = NOW() WHERE id = $1`,
        [matterId],
      );

      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      logger.error('Error updating matter field', { error, matterId, fieldId });
      throw error;
    } finally {
      client.release();
    }
  }

  private async generateOrderJoinClause(client: PoolClient, sortBy: string): Promise<string> {
    const BASE_FIELDS = ['updated_at', 'created_at'];
    const COMPUTED_FIELDS = ['cycle_time', 'sla'];
    const FALLBACK_ORDER_CLAUSE = `SELECT tt.id AS ticket_id, tt.created_at AS value FROM ticketing_ticket AS tt`;

    if (BASE_FIELDS.includes(sortBy)) {
      return `SELECT tt.id AS ticket_id, tt.${sortBy} AS value FROM ticketing_ticket AS tt`;
    }

    if (COMPUTED_FIELDS.includes(sortBy)) {
      switch (sortBy) {
        case 'cycle_time':
          return `
            SELECT 
              id AS ticket_id, 
              COALESCE(
                _cycle_completed_time_ms,
                (
                  EXTRACT(
                    EPOCH FROM NOW() - COALESCE(_cycle_started_at, created_at)
                  ) * 1000
                )::BIGINT
              ) AS value
            FROM ticketing_ticket
          `;
        case 'sla':
          return `
            SELECT id AS ticket_id, _cycle_sla_status AS value
            FROM ticketing_ticket
          `;
        default:
          logger.warn(`Unrecognized computed sort field: ${sortBy}`);
          return FALLBACK_ORDER_CLAUSE;
      }
    }

    // Ensure the sortBy field exists
    const fieldResult = await client.query(
      `SELECT id AS field_id, field_type FROM ticketing_fields WHERE name = $1`,
      [sortBy],
    );

    if (fieldResult.rows.length === 0) {
      logger.warn(`Field ${sortBy} not found`);
      return FALLBACK_ORDER_CLAUSE;
    }

    const {field_id, field_type} = fieldResult.rows[0];

    switch (field_type) {
      case 'text':
      case 'boolean':
      case 'number':
      case 'date':
      case 'currency':
        return `
        SELECT ttfv.ticket_id, ttfv.${field_type}_value AS value 
        FROM ticketing_ticket_field_value AS ttfv
        WHERE ttfv.ticket_field_id = ${escapeLiteral(field_id)}
        `;

      case 'user':
        return `
        SELECT ttfv.ticket_id, u.first_name || ' ' || u.last_name AS value 
        FROM ticketing_ticket_field_value AS ttfv
        LEFT JOIN users u ON ttfv.user_value = u.id
        WHERE ttfv.ticket_field_id = ${escapeLiteral(field_id)}
        `;

      case 'status':
        return `
        SELECT ttfv.ticket_id, tfsg.sequence AS value 
        FROM ticketing_ticket_field_value AS ttfv
        LEFT JOIN ticketing_field_status_options AS tfsg ON ttfv.status_reference_value_uuid = tfsg.id
        WHERE ttfv.ticket_field_id = ${escapeLiteral(field_id)}
        `;

      case 'select':
        return `
        SELECT ttfv.ticket_id, tfo.sequence AS value 
        FROM ticketing_ticket_field_value AS ttfv
        LEFT JOIN ticketing_field_options AS tfo ON ttfv.select_reference_value_uuid = tfo.id
        WHERE ttfv.ticket_field_id = ${escapeLiteral(field_id)}
        `;

      default:
        logger.warn(`Unsupported field type: ${field_type}`);
        return FALLBACK_ORDER_CLAUSE;
    }
  }

  private _calculateCycleTime(matterRow: MatterRow): CycleTime {
    const startedAt = matterRow._cycle_started_at || matterRow.created_at;
    const completedAt = matterRow._cycle_completed_at || new Date();
    const resolutionTimeMs = completedAt.getTime() - startedAt.getTime();
    const resolutionTimeFormatted = this._formatDuration(resolutionTimeMs);

    return {
      resolutionTimeMs,
      resolutionTimeFormatted,
      isInProgress: matterRow._cycle_sla_status === SLAStatus.IN_PROGRESS,
      startedAt,
      completedAt,
    }
  }

  private _formatDuration(durationMs: number): string {
    const MINUTE_IN_MS = 60 * 1000;
    const HOUR_IN_MS = 60 * MINUTE_IN_MS;
    const DAY_IN_MS = 24 * HOUR_IN_MS;

    return `${Math.floor(durationMs / DAY_IN_MS)}d ${Math.floor((durationMs % DAY_IN_MS) / HOUR_IN_MS)}h ${Math.floor((durationMs % HOUR_IN_MS) / MINUTE_IN_MS)}m`;
  }

  private _stringToSLAStatus(value: string | null): SLAStatus {
    return value && Object.values(SLAStatus).includes(value as SLAStatus) 
      ? (value as SLAStatus) 
      : SLAStatus.NA;
  }
}

export default MatterRepo;
