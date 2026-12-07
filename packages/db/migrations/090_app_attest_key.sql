-- 090: app attestation for app sign-in (Ruling 533, owner 07-12-2026; design
-- docs/specs/2026-12-07-app-attestation-design.md). 001-089 are untouched; additive only.
--
-- auth.app_attest_key holds one row per iPhone install that proved itself with Apple App Attest:
-- the public key Apple attested (the private key never leaves the phone's Secure Enclave) and
-- the counter of its last accepted assertion, which must go up with every use. No person, no
-- number, no store: a key is known before anyone signs in, so there is no firm_id and no
-- row-level security. Android (Play Integrity) stores nothing here; Google keeps that state.
--
-- Only the login role reads and writes it. The API deletes keys not used for 180 days when it
-- stores a new one; such a phone simply attests a new key.
CREATE TABLE auth.app_attest_key (
  key_id_hash  bytea PRIMARY KEY CHECK (octet_length(key_id_hash) = 32),
  public_key   bytea NOT NULL CHECK (octet_length(public_key) BETWEEN 64 AND 256),
  counter      bigint NOT NULL DEFAULT 0 CHECK (counter >= 0),
  receipt      bytea CHECK (octet_length(receipt) <= 16384),
  env          text NOT NULL CHECK (env IN ('production', 'development')),
  created_at   timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX app_attest_key_last_used_idx ON auth.app_attest_key (last_used_at);
GRANT SELECT, INSERT, UPDATE, DELETE ON auth.app_attest_key TO portal_auth;
