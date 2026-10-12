import { useContext, useEffect, useState } from 'react';
import { DataTable, Panel, PanelHeader, Td, Th } from '@/components/shell';
import { api } from '@/lib/api';
import { formatNumber } from '@/lib/format';
import { cn } from '@/lib/utils';
import { PlatformBadge } from './PlanCalendar';
import { ToolRunContext } from './ToolkitResults';

/** A growth plan against today's real followers (M10): read live, so it is current whenever it is opened. */

const TONE = {
  ahead: 'text-emerald-600 dark:text-emerald-400',
  'on track': 'text-emerald-600 dark:text-emerald-400',
  behind: 'text-red-600 dark:text-red-400',
  early: 'text-muted-foreground',
  unknown: 'text-muted-foreground',
};
const WORD = { ahead: 'Ahead', 'on track': 'On track', behind: 'Behind', early: 'Too early to tell', unknown: 'No numbers yet' };

export function GrowthProgress({ runId }) {
  const { siteId } = useContext(ToolRunContext) ?? {};
  const [progress, setProgress] = useState(null);
  useEffect(() => {
    if (!siteId || !runId) return;
    api
      .growthProgress(siteId, runId)
      .then(setProgress)
      .catch(() => setProgress(null));
  }, [siteId, runId]);
  if (!progress?.platforms?.length) return null;
  return (
    <Panel>
      <PanelHeader
        title={`Progress since this plan (${progress.days} day${progress.days === 1 ? '' : 's'})`}
        info="Followers now, from the daily results collection, against where the plan said they would be by today: a straight line from the start to the low end of its 90-day range. Within 15% of the line is on track."
        description="Read live from Performance"
      />
      <DataTable>
        <thead>
          <tr>
            <Th className="min-w-[120px]">Platform</Th>
            <Th numeric>At the start</Th>
            <Th numeric>Now</Th>
            <Th numeric>Expected by today</Th>
            <Th className="min-w-[110px]">Status</Th>
          </tr>
        </thead>
        <tbody>
          {progress.platforms.map((row) => (
            <tr key={row.platform}>
              <Td>
                <PlatformBadge platform={row.platform} />
              </Td>
              <Td numeric>{row.start == null ? '—' : formatNumber(row.start)}</Td>
              <Td numeric>{row.now == null ? '—' : formatNumber(row.now)}</Td>
              <Td numeric>{row.expected == null ? '—' : formatNumber(row.expected)}</Td>
              <Td className={cn('text-[13px] font-medium', TONE[row.status])}>{WORD[row.status]}</Td>
            </tr>
          ))}
        </tbody>
      </DataTable>
    </Panel>
  );
}

