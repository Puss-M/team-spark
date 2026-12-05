/**
 * Integration tests for the SQL layer, run against a real Postgres + pgvector.
 *
 * These are NOT repository tests (those speak PostgREST through supabase-js).
 * They exercise the migration's functions directly, which is where the pagination
 * and ranking semantics actually live:
 *
 *   - `search_ideas` must filter *inside* the query (author, tags) and report a
 *     window count, or "my ideas" search silently returns other people's posts
 *     and pages come back short
 *   - `match_ideas` must order by cosine distance and exclude the source row
 *   - the HNSW index must be present and actually used
 *
 * Skipped automatically when no database is reachable, so `npm test` stays green
 * on a laptop with no docker running. Enable with:
 *
 *   docker compose up -d db && sh scripts/db-migrate.sh
 *   DATABASE_URL=postgres://postgres:postgres@127.0.0.1:5433/team_spark npm test
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client } from 'pg';

const DATABASE_URL = process.env.DATABASE_URL ?? '';

const hasDb = Boolean(DATABASE_URL);

/** 384-dim unit vector pointing mostly along one axis; `seed` shifts it. */
function vec(seed: number): string {
  const v = Array.from({ length: 384 }, (_, i) => (i === seed % 384 ? 1 : 0.001));
  const norm = Math.sqrt(v.reduce((s, x) => s + x * x, 0));
  return `[${v.map((x) => (x / norm).toFixed(6)).join(',')}]`;
}

describe.skipIf(!hasDb)('SQL functions (real Postgres + pgvector)', () => {
  let db: Client;
  const alice = 'aaaaaaaa-0000-4000-8000-000000000001';
  const bob = 'bbbbbbbb-0000-4000-8000-000000000002';

  beforeAll(async () => {
    db = new Client({ connectionString: DATABASE_URL });
    await db.connect();

    await db.query('delete from likes');
    await db.query('delete from comments');
    await db.query('delete from ideas');
    await db.query('delete from profiles');
    await db.query('delete from auth.users');

    await db.query(
      `insert into auth.users (id, email, raw_user_meta_data) values
         ($1, 'alice@test.dev', '{"display_name":"Alice"}'),
         ($2, 'bob@test.dev',   '{"display_name":"Bob"}')`,
      [alice, bob],
    );

    // Alice: 3 ideas (2 matching "garden", 1 not). Bob: 1 matching.
    const insert = `insert into ideas (author_id, author_label, title, content, is_public, tags, embedding)
                    values ($1,$2,$3,$4,true,$5,$6)`;
    await db.query(insert, [alice, 'Alice', 'garden one', 'about a garden', ['nature'], vec(0)]);
    await db.query(insert, [alice, 'Alice', 'garden two', 'more garden', ['nature', 'design'], vec(1)]);
    await db.query(insert, [alice, 'Alice', 'unrelated', 'nothing here', ['misc'], vec(200)]);
    await db.query(insert, [bob, 'Bob', 'garden three', 'bobs garden', ['nature'], vec(2)]);
  }, 30_000);

  afterAll(async () => {
    await db?.end();
  });

  it('search_ideas returns only public matches with a window total', async () => {
    const { rows } = await db.query(
      `select id, total_count from search_ideas('garden', 20, 0, null, null)`,
    );
    expect(rows).toHaveLength(3);
    // total_count is the full filtered set size, repeated per row.
    expect(Number(rows[0].total_count)).toBe(3);
  });

  it('search_ideas filters by author inside the query', async () => {
    const { rows } = await db.query(
      `select author_id, total_count from search_ideas('garden', 20, 0, $1, null)`,
      [alice],
    );
    expect(rows.every((r) => r.author_id === alice)).toBe(true);
    expect(rows).toHaveLength(2);
    expect(Number(rows[0].total_count)).toBe(2);
  });

  it('search_ideas filters by tags inside the query', async () => {
    const { rows } = await db.query(
      `select id from search_ideas('garden', 20, 0, null, array['design'])`,
    );
    expect(rows).toHaveLength(1);
  });

  it('search_ideas paginates without short pages when filters are applied', async () => {
    // Page size 1, offset 0 and 1, author-filtered: two distinct rows, no gaps.
    const p1 = await db.query(`select id from search_ideas('garden', 1, 0, $1, null)`, [alice]);
    const p2 = await db.query(`select id from search_ideas('garden', 1, 1, $1, null)`, [alice]);
    expect(p1.rows).toHaveLength(1);
    expect(p2.rows).toHaveLength(1);
    expect(p1.rows[0].id).not.toBe(p2.rows[0].id);
  });

  it('match_ideas ranks by cosine similarity and excludes the source', async () => {
    const source = await db.query(
      `select id from ideas where title = 'garden one' limit 1`,
    );
    const sourceId = source.rows[0].id as string;

    const { rows } = await db.query(
      `select id, similarity from match_ideas($1::vector, 0.0, 10, $2)`,
      [vec(0), sourceId],
    );

    // The source is excluded.
    expect(rows.map((r) => r.id)).not.toContain(sourceId);
    // Similarity is descending.
    const sims = rows.map((r) => Number(r.similarity));
    expect(sims).toEqual([...sims].sort((a, b) => b - a));
    // The idea whose vector is closest to seed 0 should rank first.
    expect(rows[0].id).toBe(
      (await db.query(`select id from ideas where title = 'garden two'`)).rows[0].id,
    );
  });

  it('match_ideas respects the similarity threshold', async () => {
    // Exclude the seed-0 row itself (an identical vector would score ~1.0 and
    // legitimately clear any threshold). The remaining rows are near-orthogonal,
    // so a 0.99 cut must drop all of them, while a 0.0 cut keeps them.
    const seedZeroRow = (
      await db.query(`select id from ideas where title = 'garden one'`)
    ).rows[0].id as string;

    const strict = await db.query(
      `select id from match_ideas($1::vector, 0.99, 10, $2)`,
      [vec(0), seedZeroRow],
    );
    expect(strict.rows.length).toBe(0);

    const loose = await db.query(
      `select id from match_ideas($1::vector, 0.0, 10, $2)`,
      [vec(0), seedZeroRow],
    );
    expect(loose.rows.length).toBeGreaterThan(0);
  });

  it('the HNSW index exists on ideas.embedding', async () => {
    const { rows } = await db.query(
      `select indexdef from pg_indexes where tablename = 'ideas' and indexname = 'ideas_embedding_idx'`,
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].indexdef).toMatch(/hnsw/i);
    expect(rows[0].indexdef).toMatch(/vector_cosine_ops/i);
  });
});
