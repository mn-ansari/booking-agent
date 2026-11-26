-- Baseline for existing local installations and new salon databases.
CREATE EXTENSION IF NOT EXISTS btree_gist;
CREATE TABLE IF NOT EXISTS salons (
 id uuid PRIMARY KEY, slug text UNIQUE NOT NULL, draft jsonb NOT NULL, live jsonb, revision int NOT NULL DEFAULT 1,
 published_at timestamptz, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS members (
 id uuid PRIMARY KEY, salon uuid NOT NULL REFERENCES salons, email text UNIQUE NOT NULL, password text,
 role text NOT NULL CHECK(role IN ('owner','manager','reception','staff')), branches text[] NOT NULL DEFAULT '{}'
);
CREATE TABLE IF NOT EXISTS sessions (
 digest text PRIMARY KEY, member uuid NOT NULL REFERENCES members ON DELETE CASCADE, expires timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS appointments (
 id uuid PRIMARY KEY, salon uuid NOT NULL REFERENCES salons, reference text UNIQUE NOT NULL, branch text NOT NULL,
 staff text NOT NULL, resource text, service text NOT NULL, starts timestamptz NOT NULL, ends timestamptz NOT NULL,
 occupied tstzrange NOT NULL, status text NOT NULL CHECK(status IN ('confirmed','cancelled')),
 name text NOT NULL, phone text NOT NULL, email text NOT NULL, snapshot jsonb NOT NULL, channel text NOT NULL,
 request_key uuid NOT NULL, request_hash text NOT NULL, manage_hash text, version int NOT NULL DEFAULT 1,
 created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(salon,request_key),
 EXCLUDE USING gist(salon WITH =, staff WITH =, occupied WITH &&) WHERE (status='confirmed'),
 EXCLUDE USING gist(salon WITH =, branch WITH =, resource WITH =, occupied WITH &&) WHERE (status='confirmed' AND resource IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS appointment_access ON appointments(manage_hash) WHERE manage_hash IS NOT NULL;
CREATE TABLE IF NOT EXISTS handoffs (
 id uuid PRIMARY KEY, salon uuid NOT NULL REFERENCES salons, branch text NOT NULL, contact text NOT NULL,
 summary text NOT NULL, status text NOT NULL DEFAULT 'open', created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS audit (
 id bigserial PRIMARY KEY, salon uuid NOT NULL REFERENCES salons, actor text NOT NULL, action text NOT NULL,
 item text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS outbox (
 id uuid PRIMARY KEY, salon uuid NOT NULL REFERENCES salons, appointment uuid REFERENCES appointments,
 version int NOT NULL, kind text NOT NULL, due timestamptz NOT NULL DEFAULT now(), tries int NOT NULL DEFAULT 0,
 state text NOT NULL DEFAULT 'waiting', error text, UNIQUE(appointment,version,kind)
);
CREATE TABLE IF NOT EXISTS chats (
 id uuid PRIMARY KEY, salon uuid NOT NULL REFERENCES salons, route text NOT NULL, provider text NOT NULL, model text NOT NULL,
 context jsonb NOT NULL DEFAULT '[]', expires timestamptz NOT NULL, retain boolean NOT NULL DEFAULT false
);
CREATE TABLE IF NOT EXISTS events (provider text NOT NULL, event_id text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(provider,event_id));
CREATE TABLE IF NOT EXISTS limits (key text PRIMARY KEY, bucket bigint NOT NULL, count int NOT NULL);
CREATE TABLE IF NOT EXISTS uploads (id uuid PRIMARY KEY,salon uuid NOT NULL REFERENCES salons,name text NOT NULL,
 digest text NOT NULL,provider text NOT NULL,content bytea,created_at timestamptz NOT NULL DEFAULT now(),UNIQUE(salon,digest));
CREATE TABLE IF NOT EXISTS presence (member uuid REFERENCES members ON DELETE CASCADE,salon uuid REFERENCES salons,branch text NOT NULL,
 expires timestamptz NOT NULL, PRIMARY KEY(member,branch));
CREATE TABLE IF NOT EXISTS live_threads (id uuid PRIMARY KEY,salon uuid REFERENCES salons, branch text NOT NULL,access_hash text NOT NULL,
 items jsonb NOT NULL,closed boolean NOT NULL DEFAULT false,expires timestamptz NOT NULL);
CREATE TABLE IF NOT EXISTS changes (salon uuid NOT NULL REFERENCES salons, key uuid NOT NULL, fingerprint text NOT NULL, result jsonb NOT NULL, PRIMARY KEY(salon,key));
CREATE TABLE IF NOT EXISTS channel_messages (
 id text PRIMARY KEY, salon uuid NOT NULL REFERENCES salons, sender text NOT NULL, body text NOT NULL, source_time bigint NOT NULL,
 session uuid, reply text, state text NOT NULL DEFAULT 'waiting', tries int NOT NULL DEFAULT 0, error text, due timestamptz NOT NULL DEFAULT now()
);
