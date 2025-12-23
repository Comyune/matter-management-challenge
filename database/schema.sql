-- Matter Management MVP Database Schema
-- Set up application constants
ALTER DATABASE matter_db SET config.sla_threshold_hours = '8';
ALTER DATABASE matter_db SET config.done_status_group_name = 'Done';

-- Create enums
CREATE TYPE enum_ticketing_sla_status AS ENUM ('In Progress', 'Met', 'Breached');

-- Enable required extensions
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pg_trgm";

-- Accounts table
CREATE TABLE accounts (
    account_id SERIAL PRIMARY KEY,
    account_name VARCHAR(255) NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW() NOT NULL
);

-- Users table
CREATE TABLE users (
    id SERIAL PRIMARY KEY,
    account_id INTEGER NOT NULL REFERENCES accounts(account_id),
    email VARCHAR(255) NOT NULL UNIQUE,
    first_name VARCHAR(100),
    last_name VARCHAR(100),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW() NOT NULL
);

-- Ticketing board table
CREATE TABLE ticketing_board (
    id UUID DEFAULT uuid_generate_v4() PRIMARY KEY,
    account_id INTEGER NOT NULL REFERENCES accounts(account_id),
    name VARCHAR(255) NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW() NOT NULL
);

-- Field status groups (To Do, In Progress, Done)
CREATE TABLE ticketing_field_status_groups (
    id UUID DEFAULT uuid_generate_v4() PRIMARY KEY,
    account_id INTEGER NOT NULL REFERENCES accounts(account_id),
    name VARCHAR(255) NOT NULL,
    sequence INTEGER NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW() NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW() NOT NULL,
    deleted_at TIMESTAMP WITH TIME ZONE,
    created_by INTEGER NOT NULL REFERENCES users(id),
    updated_by INTEGER NOT NULL REFERENCES users(id),
    deleted_by INTEGER REFERENCES users(id)
);

-- Field definitions
CREATE TABLE ticketing_fields (
    id UUID DEFAULT uuid_generate_v4() PRIMARY KEY,
    account_id INTEGER NOT NULL REFERENCES accounts(account_id),
    name VARCHAR(255) NOT NULL,
    field_type VARCHAR(50) NOT NULL CHECK (field_type IN ('text', 'number', 'select', 'date', 'currency', 'boolean', 'status', 'user')),
    description TEXT,
    metadata JSONB,
    system_field BOOLEAN DEFAULT FALSE NOT NULL,
    created_by INTEGER NOT NULL REFERENCES users(id),
    updated_by INTEGER NOT NULL REFERENCES users(id),
    deleted_by INTEGER REFERENCES users(id),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW() NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW() NOT NULL,
    deleted_at TIMESTAMP WITH TIME ZONE
);

-- Select field options
CREATE TABLE ticketing_field_options (
    id UUID DEFAULT uuid_generate_v4() PRIMARY KEY,
    ticket_field_id UUID NOT NULL REFERENCES ticketing_fields(id),
    label VARCHAR(255) NOT NULL,
    sequence INTEGER NOT NULL,
    created_by INTEGER NOT NULL REFERENCES users(id),
    updated_by INTEGER NOT NULL REFERENCES users(id),
    deleted_by INTEGER REFERENCES users(id),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW() NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW() NOT NULL,
    deleted_at TIMESTAMP WITH TIME ZONE
);

-- Status field options (linked to status groups)
CREATE TABLE ticketing_field_status_options (
    id UUID DEFAULT uuid_generate_v4() PRIMARY KEY,
    ticket_field_id UUID NOT NULL REFERENCES ticketing_fields(id),
    group_id UUID NOT NULL REFERENCES ticketing_field_status_groups(id),
    label VARCHAR(255) NOT NULL,
    sequence INTEGER NOT NULL,
    metadata JSONB,
    created_by INTEGER NOT NULL REFERENCES users(id),
    updated_by INTEGER NOT NULL REFERENCES users(id),
    deleted_by INTEGER REFERENCES users(id),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW() NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW() NOT NULL,
    deleted_at TIMESTAMP WITH TIME ZONE,
    restored_at TIMESTAMP WITH TIME ZONE,
    restored_by INTEGER REFERENCES users(id)
);

-- Currency options
CREATE TABLE ticketing_currency_field_options (
    id UUID DEFAULT uuid_generate_v4() PRIMARY KEY,
    account_id INTEGER NOT NULL REFERENCES accounts(account_id),
    code VARCHAR(8) NOT NULL,
    name VARCHAR(64) NOT NULL,
    symbol VARCHAR(8) NOT NULL,
    sequence INTEGER NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW() NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW() NOT NULL,
    deleted_at TIMESTAMP WITH TIME ZONE
);

-- Ticketing tickets (matters)
CREATE TABLE ticketing_ticket (
    id UUID DEFAULT uuid_generate_v4() PRIMARY KEY,
    board_id UUID NOT NULL REFERENCES ticketing_board(id),
    platform_type VARCHAR(50) DEFAULT 'web' NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW() NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW() NOT NULL,
    _cycle_started_at TIMESTAMP WITH TIME ZONE,
    _cycle_completed_at TIMESTAMP WITH TIME ZONE,
    _cycle_completed_time_ms BIGINT,
    _cycle_sla_status enum_ticketing_sla_status DEFAULT 'In Progress' NOT NULL 
);
COMMENT ON COLUMN ticketing_ticket._cycle_started_at IS 'Computed: cycle start time';
COMMENT ON COLUMN ticketing_ticket._cycle_completed_at IS 'Computed: cycle end time';
COMMENT ON COLUMN ticketing_ticket._cycle_completed_time_ms IS 'Computed: cycle duration in milliseconds';
COMMENT ON COLUMN ticketing_ticket._cycle_sla_status IS 'Computed: SLA status (In Progress, Met, Breached)';

-- Ticket field values (EAV pattern)
CREATE TABLE ticketing_ticket_field_value (
    id UUID DEFAULT uuid_generate_v4() PRIMARY KEY,
    ticket_id UUID NOT NULL REFERENCES ticketing_ticket(id) ON DELETE CASCADE,
    ticket_field_id UUID NOT NULL REFERENCES ticketing_fields(id),
    created_by INTEGER NOT NULL REFERENCES users(id),
    updated_by INTEGER NOT NULL REFERENCES users(id),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW() NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW() NOT NULL,
    -- Value columns for different field types
    text_value TEXT,
    string_value VARCHAR(255),
    number_value NUMERIC,
    date_value TIMESTAMP WITH TIME ZONE,
    user_value INTEGER REFERENCES users(id),
    boolean_value BOOLEAN,
    currency_value JSONB, -- {amount: number, currency: string}
    select_reference_value_uuid UUID REFERENCES ticketing_field_options(id),
    status_reference_value_uuid UUID REFERENCES ticketing_field_status_options(id),
    UNIQUE(ticket_id, ticket_field_id)
);

-- Cycle time history for tracking status transitions
CREATE TABLE ticketing_cycle_time_histories (
    id UUID DEFAULT uuid_generate_v4() PRIMARY KEY,
    ticket_id UUID NOT NULL REFERENCES ticketing_ticket(id) ON DELETE CASCADE,
    status_field_id UUID NOT NULL REFERENCES ticketing_fields(id),
    from_status_id UUID REFERENCES ticketing_field_status_options(id),
    to_status_id UUID NOT NULL REFERENCES ticketing_field_status_options(id),
    transitioned_at TIMESTAMP WITH TIME ZONE DEFAULT NOW() NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW() NOT NULL
);

-- Indexes for performance
CREATE INDEX idx_ticketing_ticket_board_id ON ticketing_ticket(board_id);
CREATE INDEX idx_ticket_field_value_ticket_id ON ticketing_ticket_field_value(ticket_id);
CREATE INDEX idx_ticket_field_value_field_id ON ticketing_ticket_field_value(ticket_field_id);
CREATE INDEX idx_ticket_field_value_status_ref ON ticketing_ticket_field_value(status_reference_value_uuid);
CREATE INDEX idx_cycle_time_histories_ticket_id ON ticketing_cycle_time_histories(ticket_id);
CREATE INDEX idx_cycle_time_histories_status_field ON ticketing_cycle_time_histories(status_field_id);
CREATE INDEX idx_cycle_time_histories_to_status ON ticketing_cycle_time_histories(to_status_id);

-- Indexes for text search
CREATE INDEX idx_ticket_field_value_text_trgm ON ticketing_ticket_field_value USING gin (text_value gin_trgm_ops);
CREATE INDEX idx_ticket_field_value_string_trgm ON ticketing_ticket_field_value USING gin (string_value gin_trgm_ops);

-- Indexes for sorting and filtering
CREATE INDEX idx_ticket_field_value_number ON ticketing_ticket_field_value(number_value);
CREATE INDEX idx_ticket_field_value_date ON ticketing_ticket_field_value(date_value);
CREATE INDEX idx_ticketing_ticket_created_at ON ticketing_ticket(created_at);
CREATE INDEX idx_ticket_cycle_completed_time_ms ON ticketing_ticket(_cycle_completed_time_ms);
CREATE INDEX idx_ticket_cycle_sla_status ON ticketing_ticket(_cycle_sla_status);

-- Calculate cycle SLA status
CREATE OR REPLACE FUNCTION calculate_cycle_sla_status(started_at TIMESTAMP WITH TIME ZONE, completed_at TIMESTAMP WITH TIME ZONE)
RETURNS enum_ticketing_sla_status AS $$
DECLARE
    cycle_ms BIGINT;
BEGIN
    IF started_at IS NULL OR completed_at IS NULL THEN
        RETURN 'In Progress';
    END IF;

    cycle_ms := EXTRACT(EPOCH FROM (completed_at - started_at)) * 1000;

    IF cycle_ms > current_setting('config.sla_threshold_hours')::BIGINT * 60 * 60 * 1000 THEN
        RETURN 'Breached';
    ELSE
        RETURN 'Met';
    END IF;
END;
$$ LANGUAGE plpgsql;

-- Create trigger functions for computed columns
CREATE OR REPLACE FUNCTION update_ticketing_ticket_computed_columns()
RETURNS TRIGGER AS $$
DECLARE
  started_at TIMESTAMP WITH TIME ZONE;
  completed_at TIMESTAMP WITH TIME ZONE;
  completed_time_ms BIGINT;
BEGIN
    -- Calculate started_at
    SELECT MIN(transitioned_at) 
    FROM ticketing_cycle_time_histories 
    WHERE ticket_id = NEW.ticket_id
    AND from_status_id IS NULL
    INTO started_at;

    -- Calculate completed_at
    WITH done_status_ids AS (
        SELECT id FROM ticketing_field_status_options WHERE group_id = (
            SELECT id FROM ticketing_field_status_groups WHERE name = current_setting('config.done_status_group_name')
        )
    )
    SELECT MIN(transitioned_at)
    FROM ticketing_cycle_time_histories
    WHERE ticket_id = NEW.ticket_id
    AND to_status_id IN (SELECT id FROM done_status_ids)
    INTO completed_at;

    -- Calculate completed_time_ms
    SELECT EXTRACT(EPOCH FROM completed_at - started_at) * 1000
    INTO completed_time_ms;

    -- Update the ticket with the computed values
    UPDATE ticketing_ticket SET
        _cycle_started_at = started_at,
        _cycle_completed_at = completed_at,
        _cycle_completed_time_ms = completed_time_ms,
        _cycle_sla_status = calculate_cycle_sla_status(started_at, completed_at)
    WHERE id = NEW.ticket_id;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Trigger to update computed columns when cycle time history is updated
CREATE OR REPLACE TRIGGER update_ticketing_ticket_computed_columns_trigger
AFTER INSERT OR UPDATE
ON ticketing_cycle_time_histories
FOR EACH ROW EXECUTE FUNCTION update_ticketing_ticket_computed_columns();
