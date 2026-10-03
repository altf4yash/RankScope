import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { logger } from '../utils/logger.js';

/**
 * Numbered SQL migrations, applied once each, in order.
 *
 * Until now the only schema mechanism was `schema.sql` re-run as `CREATE TABLE IF NOT EXISTS` on every
 * boot, which can create a table but can never change one — hence the old rule "a feature adds
 * tables, never columns". That file stays exactly as it is and runs first, as the baseline; everything
 * after it is a file in `migrations/` named `NNN_snake_case.sql`, recorded in `schema_migrations` once
 * it has run.
 *
 * Two MySQL facts shape how migrations must be written:
 *   * DDL is not transactional. A file with three `CREATE TABLE`s that fails on the third leaves the
 *     first two behind, so CREATE statements use `IF NOT EXISTS` and a re-run is harmless.
 *   * A single `ALTER TABLE` is atomic (InnoDB atomic DDL, MySQL 8.0), but MySQL has no
 *     `ADD COLUMN IF NOT EXISTS`. Put all of one table's column changes in one ALTER statement, so the
 *     statement either fully happened or did not happen at all.
 *
 * An applied migration is never edited. Its checksum is compared on every boot and a mismatch is
 * logged loudly; the fix is a new migration, not a changed old one.
 */

const MIGRATIONS_DIR = path.join(import.meta.dirname, 'migrations');
const FILE_NAME = /^(\d{3})_([a-z0-9_]+)\.sql$/;

/** Serialises two processes booting at once (a pm2 reload), so a migration never runs twice. */
const LOCK_NAME = 'rankscope_schema_migrations';
const LOCK_TIMEOUT_S = 30;

const toSql = (date) => date.toISOString().slice(0, 23).replace('T', ' ');

/**
 * Line endings are normalised first: the same file checked out on Windows (CRLF) and on the Linux
 * server (LF) must not read as two different migrations.
 */
export const checksumOf = (sql) => createHash('sha256').update(String(sql).replace(/\r\n/g, '\n')).digest('hex');

/**
 * Orders the migration files and rejects anything ambiguous.
 *
 * A `.sql` file that does not follow the naming rule is an error rather than something to skip:
 * silently ignoring `4_add_column.sql` would leave a database without a change everyone assumes it has.
 *
 * @param {string[]} fileNames names in the migrations directory
 * @returns {{ version: string, name: string, file: string }[]} oldest first
 */
export function parseMigrationFiles(fileNames) {
  const migrations = [];
  const seen = new Map();

  for (const file of fileNames) {
    if (!file.endsWith('.sql')) continue;
    const match = FILE_NAME.exec(file);
    if (!match) throw new Error(`Migration "${file}" must be named NNN_snake_case.sql`);
    const [, version, name] = match;
    if (seen.has(version)) throw new Error(`Migrations "${seen.get(version)}" and "${file}" share version ${version}`);
    seen.set(version, file);
    migrations.push({ version, name, file });
  }

  return migrations.sort((a, b) => a.version.localeCompare(b.version));
}

/**
 * What has to run, and what looks wrong, given the files on disk and the rows already recorded.
 *
 * @param {{ version, name, file, checksum }[]} files
 * @param {{ version, checksum }[]} applied rows from `schema_migrations`
 */
export function planMigrations(files, applied) {
  const done = new Map(applied.map((row) => [row.version, row]));
  const onDisk = new Set(files.map((file) => file.version));

  return {
    pending: files.filter((file) => !done.has(file.version)),
    // Edited after it ran: the database has the old version of this file, not what the file now says
    changed: files.filter((file) => done.has(file.version) && done.get(file.version).checksum !== file.checksum),
    // Recorded as applied but missing from disk: usually a branch switch, worth a line in the log
    missing: applied.filter((row) => !onDisk.has(row.version)).map((row) => row.version),
  };
}

async function readMigrations(dir) {
  let names;
  try {
    names = await fs.readdir(dir);
  } catch (err) {
    if (err.code === 'ENOENT') return [];
    throw err;
  }
  const files = parseMigrationFiles(names);
  return Promise.all(
    files.map(async (entry) => {
      const sql = await fs.readFile(path.join(dir, entry.file), 'utf8');
      return { ...entry, sql, checksum: checksumOf(sql) };
    }),
  );
}

/**
 * Applies every pending migration. Never throws: a failed migration is logged with its file name and
 * the run stops there, so later migrations never run on top of a half-applied one.
 *
 * The pool must have `multipleStatements` enabled (it does: `schema.sql` needs it too).
 *
 * @returns {Promise<{ applied: string[], changed: string[], error: string|null }>}
 */
export async function runMigrations(pool, { dir = MIGRATIONS_DIR } = {}) {
  const result = { applied: [], changed: [], error: null };
  let connection;
  let locked = false;

  try {
    const files = await readMigrations(dir);
    connection = await pool.getConnection();

    const [[lock]] = await connection.query('SELECT GET_LOCK(?, ?) AS acquired', [LOCK_NAME, LOCK_TIMEOUT_S]);
    if (lock.acquired !== 1) throw new Error(`could not take the migration lock within ${LOCK_TIMEOUT_S}s`);
    locked = true;

    await connection.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version      VARCHAR(10)  NOT NULL,
        name         VARCHAR(200) NOT NULL,
        checksum     CHAR(64)     NOT NULL,
        applied_at   DATETIME(3)  NOT NULL,
        duration_ms  INT          NOT NULL,
        PRIMARY KEY (version)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);

    const [applied] = await connection.query('SELECT version, checksum FROM schema_migrations');
    const plan = planMigrations(files, applied);

    for (const file of plan.changed) {
      result.changed.push(file.file);
      logger.error(
        `Migrations: ${file.file} was edited after it was applied. The database has the old version; ` +
          'revert the edit and put the change in a new migration.',
      );
    }
    if (plan.missing.length) {
      logger.warn(`Migrations: applied but not on disk: ${plan.missing.join(', ')} (a branch switch?)`);
    }

    for (const file of plan.pending) {
      const started = Date.now();
      try {
        await connection.query(file.sql);
      } catch (err) {
        result.error = `${file.file}: ${err.message}`;
        logger.error(`Migrations: ${file.file} failed — ${err.message}. Later migrations were not run.`);
        break;
      }
      const duration = Date.now() - started;
      await connection.query(
        'INSERT INTO schema_migrations (version, name, checksum, applied_at, duration_ms) VALUES (?, ?, ?, ?, ?)',
        [file.version, file.name, file.checksum, toSql(new Date()), duration],
      );
      result.applied.push(file.file);
      logger.info(`Migrations: applied ${file.file} in ${duration}ms`);
    }
  } catch (err) {
    result.error = err.message;
    logger.error(`Migrations: ${err.message}`);
  } finally {
    if (locked) await connection.query('SELECT RELEASE_LOCK(?)', [LOCK_NAME]).catch(() => {});
    connection?.release();
  }

  return result;
}
