ALTER TABLE opportunity ADD COLUMN source TEXT NOT NULL DEFAULT 'Grants.gov';
ALTER TABLE opportunity ADD COLUMN number TEXT;
ALTER TABLE opportunity ADD COLUMN agency TEXT;
ALTER TABLE opportunity ADD COLUMN program_title TEXT;
ALTER TABLE opportunity ADD COLUMN funding_type TEXT NOT NULL DEFAULT 'grant';
ALTER TABLE opportunity ADD COLUMN status TEXT NOT NULL DEFAULT 'posted';
ALTER TABLE opportunity ADD COLUMN open_date TEXT;
ALTER TABLE opportunity ADD COLUMN close_date TEXT;
-- JSON array of applicant type codes; NULL until the source has told us.
ALTER TABLE opportunity ADD COLUMN applicant_types TEXT;
ALTER TABLE opportunity ADD COLUMN official_url TEXT;
ALTER TABLE opportunity ADD COLUMN relevant INTEGER NOT NULL DEFAULT 0;
ALTER TABLE opportunity ADD COLUMN first_relevant_at TEXT;
ALTER TABLE opportunity ADD COLUMN digested_at TEXT;
ALTER TABLE opportunity ADD COLUMN last_seen_at TEXT;
