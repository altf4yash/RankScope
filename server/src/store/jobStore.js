import { randomUUID } from 'node:crypto';

const MAX_JOBS = 50;

/**
 * In-memory crawl job repository.
 * Keeps the same async interface a MongoDB-backed store will expose (Week 7),
 * so callers won't change when persistence is added.
 */
class InMemoryJobStore {
  #jobs = new Map();

  async create(fields) {
    const job = {
      id: randomUUID(),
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
    this.#jobs.set(job.id, job);
    this.#evictOldest();
    return job;
  }

  async get(id) {
    return this.#jobs.get(id) ?? null;
  }

  async list() {
    return [...this.#jobs.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async update(id, patch) {
    const job = this.#jobs.get(id);
    if (!job) return null;
    Object.assign(job, patch);
    return job;
  }

  async remove(id) {
    return this.#jobs.delete(id);
  }

  #evictOldest() {
    if (this.#jobs.size <= MAX_JOBS) return;
    const finished = [...this.#jobs.values()]
      .filter((job) => !['queued', 'running'].includes(job.status))
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    for (const job of finished.slice(0, this.#jobs.size - MAX_JOBS)) this.#jobs.delete(job.id);
  }
}

export const jobStore = new InMemoryJobStore();
