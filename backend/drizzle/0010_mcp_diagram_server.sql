CREATE TABLE chat_operation_results (
  request_id uuid PRIMARY KEY,
  operation text NOT NULL CHECK (operation IN ('create', 'open-child', 'edit', 'recover')),
  input_digest text NOT NULL,
  diagram_id uuid NOT NULL,
  result jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE chat_recovery_checkpoints (
  diagram_id uuid PRIMARY KEY REFERENCES diagrams(id) ON DELETE CASCADE,
  checkpoint_id uuid NOT NULL UNIQUE,
  destructive_request_id uuid NOT NULL,
  schema_version integer NOT NULL CHECK (schema_version = 1),
  before_snapshot jsonb NOT NULL,
  expected_after_token text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
