import pool from '../../../db/pool.js';
import { Matter, MatterListParams, FieldValue, UserValue, CurrencyValue, StatusValue } from '../../types.js';
import logger from '../../../utils/logger.js';
import { escapeLiteral, PoolClient } from 'pg';
import config from '../../../utils/config.js';

export type SortOrder = 'asc' | 'desc';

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
        searchCondition = `AND tt.id IN (SELECT ticket_id FROM ticket_search)`;
      }

      const queryParams: (string | number)[] = [];
      const orderJoinClause = await this.generateOrderJoinClause(client, sortBy);

      // Get total count
      const countQuery = `
        WITH 
          done_status_ids AS (${this._cteDoneStatusIds}),
          cycle_times AS (${this._cteCycleTimes}),
          cycle_times_with_sla_status AS (${this._cteCycleTimesWithSLAStatus()}),
          ticket_search AS (${this._cteTicketSearch(search)})
        SELECT COUNT(DISTINCT tt.id) as total
        FROM ticketing_ticket AS tt
        WHERE 1=1 ${searchCondition}
      `;
      
      const countResult = await client.query(countQuery, queryParams);
      const total = parseInt(countResult.rows[0].total);

      // Get matters
      const mattersQuery = `
        WITH 
          done_status_ids AS (${this._cteDoneStatusIds}),
          cycle_times AS (${this._cteCycleTimes}),
          cycle_times_with_sla_status AS (${this._cteCycleTimesWithSLAStatus()}),
          ticket_search AS (${this._cteTicketSearch(search)})
        SELECT DISTINCT tt.id, tt.board_id, tt.created_at, tt.updated_at, ordering.value
        FROM ticketing_ticket AS tt
        LEFT JOIN (${orderJoinClause}) AS ordering ON tt.id = ordering.ticket_id
        WHERE 1=1 ${searchCondition}
        ORDER BY ordering.value ${sortOrder.toUpperCase()} NULLS LAST
        LIMIT $1 OFFSET $2
      `;
      
      queryParams.push(limit, offset);
      const mattersResult = await client.query(mattersQuery, queryParams);

      // Get all fields for these matters
      const matters: Matter[] = [];

      for (const matterRow of mattersResult.rows) {
        const fields = await this.getMatterFields(client, matterRow.id);
        
        matters.push({
          id: matterRow.id,
          boardId: matterRow.board_id,
          fields,
          createdAt: matterRow.created_at,
          updatedAt: matterRow.updated_at,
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

  async getCycleDatetimes(
    ticketId: string
  ): Promise<{ startedAt: Date | null; completedAt: Date | null; slaStatus: string }> {
    const client = await pool.connect();

    const query = `
      WITH 
        done_status_ids AS (${this._cteDoneStatusIds}),
        cycle_times AS (${this._cteCycleTimes}),
        cycle_times_with_sla_status AS (${this._cteCycleTimesWithSLAStatus()})
      SELECT start_at, completed_at, sla_status
      FROM cycle_times_with_sla_status
      WHERE ticket_id = $1;
    `;

    try {
      const {rows} = await client.query(query, [ticketId]);
      const row = rows[0] || {};
      return {
        startedAt: row.start_at ? new Date(row.start_at) : null,
        completedAt: row.completed_at ? new Date(row.completed_at) : null,
        slaStatus: row.sla_status,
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
                (EXTRACT(EPOCH FROM NOW() - COALESCE(_cycle_started_at, created_at)) * 1000)::BIGINT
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

  private readonly _doneStatusGroupName : string = 'Done';

  private readonly _cteDoneStatusIds : string = `
    SELECT tfso.id 
    FROM ticketing_field_status_options AS tfso 
    INNER JOIN ticketing_field_status_groups AS tfsg 
      ON tfsg.deleted_at IS NULL
      AND tfso.group_id = tfsg.id 
      AND tfsg.name = ${escapeLiteral(this._doneStatusGroupName)}
  `;

  private readonly _cteCycleTimes : string = `
    SELECT 
      tt.id AS ticket_id,
      MIN(tcth.transitioned_at) FILTER (WHERE tcth.from_status_id IS NULL) AS start_at,
      MAX(tcth.transitioned_at) FILTER (WHERE dsi.id IS NOT NULL) AS completed_at,
      COALESCE(
        MAX(tcth.transitioned_at) FILTER (WHERE dsi.id IS NOT NULL),
        NOW()
      ) AS stop_at
    FROM ticketing_ticket AS tt
    INNER JOIN ticketing_cycle_time_histories AS tcth ON tt.id = tcth.ticket_id
    LEFT JOIN done_status_ids AS dsi ON tcth.to_status_id = dsi.id
    GROUP BY tt.id
  `;

  private _cteTicketSearch(search: string): string {
    search = search.trim();

    if(search.length === 0) {
      return `SELECT id FROM ticketing_ticket`;
    }

    const escapedSearch = escapeLiteral(search);
    const numberSearch = escapeLiteral(search.replace(/,/g, ''));
    const ilikeSearch = escapeLiteral(`%${search}%`);

    return `
      SELECT DISTINCT ttfv.ticket_id
      FROM ticketing_ticket_field_value AS ttfv
      LEFT JOIN users ON ttfv.user_value = users.id
      LEFT JOIN ticketing_field_status_options AS tfsg ON ttfv.status_reference_value_uuid = tfsg.id
      LEFT JOIN ticketing_field_options AS tfo ON ttfv.select_reference_value_uuid = tfo.id
      LEFT JOIN cycle_times_with_sla_status AS ctwss ON ttfv.ticket_id = ctwss.ticket_id
      WHERE 
        ttfv.number_value::text = ${numberSearch}
        OR tfsg.label = ${escapedSearch}
        OR tfo.label = ${escapedSearch}
        OR to_char(ttfv.date_value, 'Mon FMDD, YYYY') = ${escapedSearch}
        OR (ttfv.currency_value->'amount')::text = ${numberSearch}
        OR ctwss.sla_status = ${escapedSearch}
        OR ttfv.text_value %> ${escapedSearch}
        OR ttfv.string_value %> ${escapedSearch}
        OR to_char(ttfv.date_value, 'YYYY-MM-DD') ILIKE ${ilikeSearch}
        OR CONCAT(users.first_name, ' ', users.last_name) ILIKE ${ilikeSearch}

      UNION 

      SELECT DISTINCT ticket_id
      FROM (
        SELECT 
          ticket_id,
          EXTRACT(DAY FROM stop_at - start_at)
            || 'd '
            || EXTRACT(HOUR FROM stop_at - start_at)
            || 'h '
            || EXTRACT(MINUTE FROM stop_at - start_at)
            || 'm' AS duration_formatted
        FROM cycle_times
      ) AS durations
      WHERE duration_formatted ILIKE ${ilikeSearch}
    `;
  }

  private _cteCycleTimesWithSLAStatus() : string {
    return `
      SELECT 
        ticket_id,
        completed_at,
        stop_at,
        start_at,
        stop_at - start_at AS duration,
        CASE 
          WHEN completed_at IS NULL THEN 'In Progress'
          WHEN EXTRACT(EPOCH FROM (stop_at - start_at)) * 1000 > ${this._cteSLAThresholdMs}
          THEN 'Breached' 
          ELSE 'Met'
        END AS sla_status
      FROM cycle_times
    `;
  }

  private _cteSLAThresholdMs : number = config.SLA_THRESHOLD_HOURS * 1000 * 60 * 60;
}

export default MatterRepo;
