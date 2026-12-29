import { sql, type Kysely } from 'kysely';

/*
 * BR-63: a report carries up to 10 images and 3 videos, one row per file. The first image and
 * video are still written to issue_reports.image_key / video_key, so an older build keeps
 * serving them. Additive: existing reports' files are copied here.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
CREATE TABLE issue_report_media (
  key        text PRIMARY KEY CHECK (length(key) BETWEEN 1 AND 200),
  report_id  uuid NOT NULL REFERENCES issue_reports (id) ON DELETE CASCADE,
  kind       text NOT NULL CHECK (kind IN ('image', 'video')),
  position   smallint NOT NULL CHECK (position >= 0),
  UNIQUE (report_id, kind, position)
);
INSERT INTO issue_report_media (key, report_id, kind, position)
  SELECT image_key, id, 'image', 0 FROM issue_reports WHERE image_key IS NOT NULL
  UNION ALL
  SELECT video_key, id, 'video', 0 FROM issue_reports WHERE video_key IS NOT NULL;
`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP TABLE issue_report_media;`.execute(db);
}
