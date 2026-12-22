-- Universal Creative Super Studio — database design (PostgreSQL)
-- Status: DESIGN. Not deployed. Apply only with a real database + migrations.
CREATE TABLE users (
  id UUID PRIMARY KEY, email TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,            -- Argon2id, never plaintext
  display_name TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE sessions (
  id UUID PRIMARY KEY, user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL, expires_at TIMESTAMPTZ NOT NULL);
CREATE TABLE teams (id UUID PRIMARY KEY, name TEXT NOT NULL, owner_id UUID NOT NULL REFERENCES users(id));
CREATE TABLE team_members (
  team_id UUID NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('owner','editor','viewer','client')),
  PRIMARY KEY (team_id, user_id));
CREATE TABLE projects (
  id UUID PRIMARY KEY, owner_id UUID NOT NULL REFERENCES users(id),
  team_id UUID REFERENCES teams(id), dept_id TEXT NOT NULL, name TEXT NOT NULL,
  data JSONB NOT NULL,                    -- full project incl. Phase 2 editor state
  visibility TEXT NOT NULL DEFAULT 'private' CHECK (visibility IN ('private','team','client','public')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE project_revisions (
  id UUID PRIMARY KEY, project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  author_id UUID REFERENCES users(id), label TEXT, snapshot JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE approvals (
  id UUID PRIMARY KEY, project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  requested_by UUID REFERENCES users(id), decided_by UUID REFERENCES users(id),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','changes_requested')),
  note TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT now(), decided_at TIMESTAMPTZ);
CREATE TABLE assets (
  id UUID PRIMARY KEY, owner_id UUID NOT NULL REFERENCES users(id),
  name TEXT NOT NULL, kind TEXT NOT NULL, storage_key TEXT NOT NULL, license TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now());
-- Permissions rule: every project query filters by owner_id OR team membership;
-- client role sees only projects shared with visibility='client' + approval rows.
CREATE INDEX idx_projects_owner ON projects(owner_id);
CREATE INDEX idx_revisions_project ON project_revisions(project_id, created_at DESC);
-- Phase 4 additions (design for PostgreSQL migration; runtime is JSON store v4)
CREATE TABLE user_settings (user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  value JSONB NOT NULL DEFAULT '{}', updated_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE cloud_templates (id UUID PRIMARY KEY, owner_id UUID NOT NULL REFERENCES users(id),
  dept_id TEXT, name TEXT NOT NULL, data JSONB NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE sync_ops (user_id UUID NOT NULL REFERENCES users(id), client_op_id TEXT NOT NULL,
  project_id UUID, version INT, created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, client_op_id));  -- idempotent offline-queue retries
CREATE TABLE project_tombstones (project_id UUID PRIMARY KEY, audience JSONB NOT NULL,
  deleted_at TIMESTAMPTZ NOT NULL DEFAULT now());  -- sync pull deletions
