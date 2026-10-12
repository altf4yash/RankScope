import { ExternalLink } from 'lucide-react';
import { DataTable, Panel, PanelHeader, Td, Th } from '@/components/shell';
import { formatNumber, formatPosition } from '@/lib/format';

/**
 * The three gaps, each in its own table.
 *
 * They stay separate here even though the queue merges them, because each answers a different
 * question: what page type is missing, what subject is missing, and which exact query we lose.
 */

const pct = (value) => `${Math.round((value ?? 0) * 100)}%`;

export function GapLists({ gaps }) {
  return (
    <div className="space-y-4">
      <PageGaps rows={gaps.pages} />
      <KeywordGaps rows={gaps.keywords} />
      <ContentGaps rows={gaps.content} />
    </div>
  );
}

function Empty({ children }) {
  return <p className="px-4 py-6 text-[13px] text-muted-foreground">{children}</p>;
}

function PageGaps({ rows }) {
  return (
    <Panel>
      <PanelHeader
        title="Page gap"
        description="Page types most competitors have and we do not"
      />
      {!rows.length ? (
        <Empty>Nothing missing, or fewer than two competitors have been crawled.</Empty>
      ) : (
        <DataTable>
          <thead>
            <tr>
              <Th>Missing page</Th>
              <Th numeric>Coverage</Th>
              <Th info="The competitors that have this kind of page.">Who has it</Th>
              <Th info="What the competitors’ pages of this kind have in common, so yours is not thinner.">What it must contain</Th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.type} className="transition-colors hover:bg-muted/40">
                <Td>
                  <span className="font-medium">{row.label}</span>
                </Td>
                <Td numeric>{pct(row.coverage)}</Td>
                <Td>
                  <div className="w-0 min-w-full space-y-0.5">
                    {row.competitors.slice(0, 4).map((entry) => (
                      <div key={entry.domain} className="truncate text-xs">
                        {entry.example ? (
                          <a
                            href={entry.example}
                            target="_blank"
                            rel="noreferrer noopener"
                            className="inline-flex items-center gap-1 hover:underline"
                          >
                            {entry.domain}
                            <ExternalLink className="size-2.5 shrink-0 text-muted-foreground" />
                          </a>
                        ) : (
                          entry.domain
                        )}
                      </div>
                    ))}
                  </div>
                </Td>
                <Td>
                  <div className="w-0 min-w-full text-xs text-muted-foreground">{row.needs}</div>
                </Td>
              </tr>
            ))}
          </tbody>
        </DataTable>
      )}
    </Panel>
  );
}

function KeywordGaps({ rows }) {
  return (
    <Panel>
      <PanelHeader
        title="Keyword gap"
        description="Questions where the answer engine cites a competitor and not us"
      />
      {!rows.length ? (
        <Empty>No tracked competitor is winning a question we lose. Run a sweep, then Discover.</Empty>
      ) : (
        <DataTable>
          <thead>
            <tr>
              {/* Without a floor the column collapses to "health i…" on a phone; the table scrolls
                  inside its own container, so giving it room costs nothing */}
              <Th className="min-w-[220px]">Question</Th>
              <Th className="min-w-[160px]">Cited instead</Th>
              <Th numeric>Impressions</Th>
              <Th numeric>Our position</Th>
              <Th info="Read, not quoted: the AI read your page but cited a competitor (nearest win). Not retrieved: your site was not even read.">Signal</Th>
            </tr>
          </thead>
          <tbody>
            {rows.slice(0, 60).map((row) => (
              <tr key={row.query} className="transition-colors hover:bg-muted/40">
                <Td>
                  {/* Wraps rather than truncates: the question is the whole point of the row */}
                  <div className="w-0 min-w-full whitespace-normal break-words font-medium">{row.query}</div>
                  {row.category && <div className="text-[11px] text-muted-foreground">{row.category}</div>}
                </Td>
                <Td>
                  <div className="w-0 min-w-full whitespace-normal break-words text-xs">
                    {row.competitors.join(', ')}
                  </div>
                </Td>
                <Td numeric>{row.impressions ? formatNumber(row.impressions) : '—'}</Td>
                <Td numeric>{formatPosition(row.position)}</Td>
                <Td>
                  <span className="text-xs text-muted-foreground">
                    {row.nearMiss ? 'read, not quoted' : 'not retrieved'}
                  </span>
                </Td>
              </tr>
            ))}
          </tbody>
        </DataTable>
      )}
    </Panel>
  );
}

function ContentGaps({ rows }) {
  return (
    <Panel>
      <PanelHeader title="Content gap" description="Subjects competitors write about and we do not" />
      {!rows.length ? (
        <Empty>No shared topic is missing from our site, or fewer than two competitors have been crawled.</Empty>
      ) : (
        <DataTable>
          <thead>
            <tr>
              <Th>Topic</Th>
              <Th numeric>Competitors</Th>
              <Th numeric>Their pages</Th>
              <Th>Who covers it</Th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.topic} className="transition-colors hover:bg-muted/40">
                <Td>
                  <span className="font-medium">{row.topic}</span>
                </Td>
                <Td numeric>{row.competitors.length}</Td>
                <Td numeric>{row.pages}</Td>
                <Td>
                  <div className="w-0 min-w-full truncate text-xs text-muted-foreground">
                    {row.competitors.map((entry) => entry.domain).join(', ')}
                  </div>
                </Td>
              </tr>
            ))}
          </tbody>
        </DataTable>
      )}
    </Panel>
  );
}
