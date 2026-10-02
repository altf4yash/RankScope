import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import mysql from 'mysql2/promise';
import { gradeFor } from '../services/analysis/scoring.js';
import { runMigrations } from './migrate.js';

/**
 * MySQL-backed crawl job repository.
 *
 * Exposes exactly the interface `InMemoryJobStore` does (`create/get/list/update/remove`), so no caller
 * knows or cares which store is active.
 *
 * Two shape choices, both about size:
 *   * Pages live in `crawl_pages`, not inside the job row. A 200-page crawl carries every page's full
 *     extracted text; embedding that would make `list()` drag megabytes it never reads.
 *   * Scores are promoted to columns, so the jobs list and the score-history chart never parse JSON.
 */

/** MySQL wants `YYYY-MM-DD HH:MM:SS.mmm`; the app speaks ISO strings everywhere else. */
const toSql = (iso) => (iso ? new Date(iso).toISOString().slice(0, 23).replace('T', ' ') : null);
const toIso = (value) => (value ? new Date(value).toISOString() : null);

/** mysql2 parses JSON columns itself, but some driver/server combinations hand back a string. */
const parseJson = (value, fallback = null) => {
  if (value == null) return fallback;
  if (typeof value !== 'string') return value;
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
};

/**
 * Opens a pool and applies the schema. Throws when the database is unreachable or the credentials are
 * rejected, which is what lets `store/index.js` decide whether to fall back to the in-memory store.
 * The pool is shared with the site store, so both live on one set of connections.
 */
export async function createPool(databaseUrl) {
  const pool = mysql.createPool({
    uri: databaseUrl,
    waitForConnections: true,
    connectionLimit: 10,
    // schema.sql is several statements in one string
    multipleStatements: true,
    // Every DATETIME is written as a UTC string (`toSql`), so it must be read back as UTC. The driver
    // default is the machine's zone, which on an IST machine shifted every timestamp by 5h30.
    timezone: 'Z',
  });

  try {
    // Fail here, loudly, rather than on the first crawl
    const connection = await pool.getConnection();
    connection.release();
    const schema = await fs.readFile(path.join(import.meta.dirname, 'schema.sql'), 'utf8');
    await pool.query(schema);
  } catch (err) {
    await pool.end().catch(() => {});
    throw err;
  }

  // After the baseline, so a migration can alter a table schema.sql created. A failed migration is
  // logged and leaves MySQL in use: falling back to memory would hide every existing crawl and draft
  // to protect the one feature whose tables are missing.
  await runMigrations(pool);

  return pool;
}

/**
 * Rebuilds just enough of `analysis` for a list row from the promoted score columns.
 *
 * Lists show scores, never issues, so this avoids reading the blob at all. `counts` is deliberately
 * absent rather than faked — a caller that needs issue counts has to fetch the job.
 */
function analysisFromColumns(row) {
  const pillars = { seo: row.seo_score, aeo: row.aeo_score, geo: row.geo_score };
  if (Object.values(pillars).every((score) => score == null)) return null;

  const analysis = {};
  for (const [pillar, score] of Object.entries(pillars)) {
    if (score != null) analysis[pillar] = { pillar, score, grade: gradeFor(score) };
  }
  analysis.overall = { score: row.overall_score ?? null, grade: gradeFor(row.overall_score) };
  return analysis;
}

/** Overall score is the plain average of the pillars that produced one, matching `runAnalysis`. */
export function overallOf(analysis) {
  const scores = ['seo', 'aeo', 'geo'].map((pillar) => analysis?.[pillar]?.score).filter((score) => score != null);
  if (!scores.length) return null;
  return Math.round(scores.reduce((sum, score) => sum + score, 0) / scores.length);
}

export class MySqlJobStore {
  #pool;

  constructor(pool) {
    this.#pool = pool;
  }

  async create(fields) {
    const job = {
      id: randomUUID(),
      siteId: null,
      status: 'queued',
      createdAt: new Date().toISOString(),
      startedAt: null,
      finishedAt: null,
      progress: { crawled: 0, queued: 0, inFlight: 0, skipped: 0, maxPages: fields.options?.maxPages ?? 1, percent: 0 },
      siteChecks: null,
      pages: [],
      skipped: [],
      summary: null,
      analysis: null,
      error: null,
      cancelRequested: false,
      ...fields,
    };

    await this.#pool.execute(
      `INSERT INTO crawl_jobs
         (id, site_id, url, status, created_at, started_at, finished_at, pages_crawled, error,
          options, progress, skipped)
       VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)`,
      [
        job.id,
        job.siteId,
        job.url ?? job.options?.startUrl ?? '',
        job.status,
        toSql(job.createdAt),
        toSql(job.startedAt),
        toSql(job.finishedAt),
        job.error,
        JSON.stringify(job.options ?? null),
        JSON.stringify(job.progress ?? null),
        JSON.stringify(job.skipped ?? []),
      ],
    );

    return job;
  }

  async get(id) {
    const [rows] = await this.#pool.execute('SELECT * FROM crawl_jobs WHERE id = ?', [id]);
    if (!rows.length) return null;
    // Ordered in Node, not by MySQL: see `orderPageRows`
    const [pages] = await this.#pool.execute('SELECT page_id, data FROM crawl_pages WHERE job_id = ?', [id]);
    return this.#toJob(rows[0], orderPageRows(pages).map((row) => parseJson(row.data, {})));
  }

  /**
   * Summaries only. Two things this must never do:
   *   * select `analysis` — it holds every issue and per-page result, and sorting rows that wide
   *     blows MySQL's sort buffer (`ER_OUT_OF_SORTMEMORY`). The scores are columns precisely so this
   *     query does not need the blob.
   *   * select pages — callers that need them call `get`.
   */
  /**
   * Every crawl carries who it was for, so the list can tell our sites apart from competitors.
   *
   * A competitor crawl is a `site_id = NULL` row, which on its own is indistinguishable from an
   * ad-hoc crawl of a stranger's URL. `competitors.last_job_id` names the newest crawl per
   * competitor; older ones are matched on the domain instead, which is why both joins are here.
   */
  async list() {
    const [rows] = await this.#pool.query(
      `SELECT j.id, j.site_id, j.url, j.status, j.created_at, j.started_at, j.finished_at,
              j.seo_score, j.aeo_score, j.geo_score, j.overall_score, j.pages_crawled, j.error,
              j.options, j.progress, j.summary, j.site_checks,
              s.name AS site_name, s.domain AS site_domain,
              COALESCE(c.domain, cd.domain) AS competitor_domain,
              COALESCE(c.name, cd.name)     AS competitor_name
         FROM crawl_jobs j
         LEFT JOIN sites s        ON s.id = j.site_id
         LEFT JOIN competitors c  ON c.last_job_id = j.id
         LEFT JOIN competitors cd ON j.site_id IS NULL
                                 AND c.id IS NULL
                                 AND SUBSTRING_INDEX(SUBSTRING_INDEX(j.url, '://', -1), '/', 1) IN (cd.domain, CONCAT('www.', cd.domain))
        ORDER BY j.created_at DESC
        LIMIT 200`,
    );
    return rows.map((row) => ({ ...this.#toJob(row, []), analysis: analysisFromColumns(row), owner: ownerOf(row) }));
  }

  async update(id, patch) {
    const current = await this.get(id);
    if (!current) return null;
    const next = { ...current, ...patch };

    const columns = {
      site_id: next.siteId ?? null,
      url: next.url ?? '',
      status: next.status,
      started_at: toSql(next.startedAt),
      finished_at: toSql(next.finishedAt),
      seo_score: next.analysis?.seo?.score ?? null,
      aeo_score: next.analysis?.aeo?.score ?? null,
      geo_score: next.analysis?.geo?.score ?? null,
      overall_score: overallOf(next.analysis),
      pages_crawled: next.pages?.length ?? 0,
      error: next.error ?? null,
      options: JSON.stringify(next.options ?? null),
      progress: JSON.stringify(next.progress ?? null),
      site_checks: JSON.stringify(next.siteChecks ?? null),
      summary: JSON.stringify(next.summary ?? null),
      skipped: JSON.stringify(next.skipped ?? []),
      analysis: JSON.stringify(next.analysis ?? null),
    };

    const assignments = Object.keys(columns).map((column) => `${column} = ?`).join(', ');
    await this.#pool.execute(`UPDATE crawl_jobs SET ${assignments} WHERE id = ?`, [...Object.values(columns), id]);

    // Pages are rewritten only when the patch carries them: a status-only patch must not delete the
    // pages a running crawl has already stored.
    if (patch.pages) await this.#replacePages(id, patch.pages, next.analysis);

    return next;
  }

  async remove(id) {
    const [result] = await this.#pool.execute('DELETE FROM crawl_jobs WHERE id = ?', [id]);
    return result.affectedRows > 0;
  }

  /** Score history for one site, oldest first — the trend chart, and Phase 7's baseline. */
  async history(siteId, limit = 50) {
    const [rows] = await this.#pool.query(
      `SELECT id, created_at, seo_score, aeo_score, geo_score, overall_score, pages_crawled
         FROM crawl_jobs
        WHERE site_id = ? AND status IN ('completed', 'cancelled')
        ORDER BY created_at DESC
        LIMIT ?`,
      [siteId, Number(limit)],
    );
    return rows
      .map((row) => ({
        jobId: row.id,
        createdAt: toIso(row.created_at),
        seo: row.seo_score,
        aeo: row.aeo_score,
        geo: row.geo_score,
        overall: row.overall_score,
        pagesCrawled: row.pages_crawled,
      }))
      .reverse();
  }

  async #replacePages(jobId, pages, analysis) {
    await this.#pool.execute('DELETE FROM crawl_pages WHERE job_id = ?', [jobId]);
    if (!pages.length) return;

    const scoreFor = (pillar, pageId) =>
      analysis?.[pillar]?.pages?.find((page) => page.pageId === pageId)?.score ?? null;

    const values = pages.map((page) => [
      jobId,
      String(page.id),
      page.finalUrl || page.url || '',
      page.statusCode ?? null,
      page.content?.wordCount ?? null,
      scoreFor('seo', page.id),
      scoreFor('aeo', page.id),
      scoreFor('geo', page.id),
      JSON.stringify(page),
    ]);

    // One multi-row insert; a 200-page crawl would otherwise be 200 round trips
    await this.#pool.query(
      `INSERT INTO crawl_pages
         (job_id, page_id, url, status_code, word_count, seo_score, aeo_score, geo_score, data)
       VALUES ?`,
      [values],
    );
  }

  #toJob(row, pages) {
    return {
      id: row.id,
      siteId: row.site_id,
      url: row.url,
      status: row.status,
      createdAt: toIso(row.created_at),
      startedAt: toIso(row.started_at),
      finishedAt: toIso(row.finished_at),
      options: parseJson(row.options, {}),
      progress: parseJson(row.progress, null),
      siteChecks: parseJson(row.site_checks, null),
      summary: parseJson(row.summary, null),
      skipped: parseJson(row.skipped, []),
      analysis: parseJson(row.analysis, null),
      pages,
      // `list()` returns no page objects on purpose, so the count has to come from the column or
      // every crawl in the list would report zero pages.
      pagesCrawled: row.pages_crawled ?? pages.length,
      error: row.error,
      // In-flight state that only matters to the running process, so it is not persisted
      cancelRequested: false,
    };
  }
}

/**
 * Crawl pages in crawl order, sorted here rather than by MySQL.
 *
 * `crawl_pages.data` holds a page's full extracted text, so a content-heavy 25-page crawl is several
 * megabytes; an `ORDER BY` over rows that wide blows the sort buffer (`ER_OUT_OF_SORTMEMORY`) and the
 * whole crawl fails to open. bajajgeneralinsurance.com was the first crawl big enough to trip it. The
 * rows are parsed into memory anyway, so sorting on the small key costs nothing.
 *
 * Page ids are numeric strings ("1", "2", … "25") and must sort numerically: lexical order puts page
 * 10 before page 2. Anything non-numeric sorts after the numbers, by text.
 */
export function orderPageRows(rows) {
  return [...rows].sort((a, b) => {
    const left = Number(a.page_id);
    const right = Number(b.page_id);
    return (
      (Number.isNaN(left) ? Infinity : left) - (Number.isNaN(right) ? Infinity : right) ||
      String(a.page_id).localeCompare(String(b.page_id))
    );
  });
}

/**
 * Who a crawl was for: one of our sites, a tracked competitor, or a one-off URL.
 *
 * The Crawls list showed all three identically, so a competitor crawl looked like a crawl of our own
 * site and the numbers next to it read as ours. Pure, so it can be tested without a database.
 */
export function ownerOf(row) {
  if (row.site_id) {
    return { kind: 'site', name: row.site_name ?? row.site_domain ?? null, domain: row.site_domain ?? null };
  }
  if (row.competitor_domain) {
    return { kind: 'competitor', name: row.competitor_name ?? row.competitor_domain, domain: row.competitor_domain };
  }
  return { kind: 'adhoc', name: null, domain: null };
}
