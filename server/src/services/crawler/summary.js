const sum = (values) => values.reduce((total, value) => total + (value || 0), 0);
const avg = (values) => (values.length ? Math.round(sum(values) / values.length) : 0);

/** Site-level aggregates of raw crawl data (no scoring yet — that is Phase 2). */
export function summarizeCrawl(pages) {
  const succeeded = pages.filter((page) => !page.error);

  const statusCodes = {};
  for (const page of pages) {
    const key = page.status ? String(page.status) : 'failed';
    statusCodes[key] = (statusCodes[key] || 0) + 1;
  }

  const schemaTypes = {};
  for (const page of succeeded) {
    for (const type of page.schema?.types || []) schemaTypes[type] = (schemaTypes[type] || 0) + 1;
  }

  return {
    pagesCrawled: pages.length,
    pagesSucceeded: succeeded.length,
    pagesFailed: pages.length - succeeded.length,
    statusCodes,
    avgResponseTimeMs: avg(pages.map((page) => page.responseTimeMs).filter(Boolean)),
    totalWords: sum(succeeded.map((page) => page.content?.wordCount)),
    avgWordCount: avg(succeeded.map((page) => page.content?.wordCount || 0)),
    images: {
      total: sum(succeeded.map((page) => page.images?.total)),
      missingAlt: sum(succeeded.map((page) => page.images?.missingAlt)),
    },
    links: {
      internal: sum(succeeded.map((page) => page.links?.internal)),
      external: sum(succeeded.map((page) => page.links?.external)),
    },
    pagesMissingTitle: succeeded.filter((page) => !page.meta?.title).length,
    pagesMissingDescription: succeeded.filter((page) => !page.meta?.description).length,
    pagesMissingH1: succeeded.filter((page) => !page.headings?.counts.h1).length,
    pagesWithSchema: succeeded.filter((page) => page.schema?.hasSchema).length,
    nonIndexablePages: succeeded.filter((page) => page.indexability && !page.indexability.indexable).length,
    schemaTypes,
  };
}

/** Lightweight row used by tables and socket updates. */
export function toPageSummary(page) {
  return {
    id: page.id,
    url: page.url,
    finalUrl: page.finalUrl,
    depth: page.depth,
    status: page.status,
    error: page.error,
    title: page.meta?.title ?? null,
    wordCount: page.content?.wordCount ?? null,
    h1Count: page.headings?.counts.h1 ?? null,
    imageCount: page.images?.total ?? null,
    imagesMissingAlt: page.images?.missingAlt ?? null,
    internalLinks: page.links?.internal ?? null,
    externalLinks: page.links?.external ?? null,
    schemaTypes: page.schema?.types ?? [],
    indexable: page.indexability?.indexable ?? null,
    responseTimeMs: page.responseTimeMs ?? null,
    renderedWithJs: page.renderedWithJs ?? false,
  };
}
