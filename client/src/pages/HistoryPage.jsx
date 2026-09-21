import { Link } from 'react-router-dom';
import { History, Plus } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { JobsTable } from '@/components/crawl/JobsTable';
import { EmptyState, PageHeader } from '@/components/shared';
import { useJobs } from '@/hooks/useJobs';
import { api } from '@/lib/api';
import { hostnameOf } from '@/lib/format';

export function HistoryPage() {
  const { jobs, loading, error, refresh } = useJobs();

  async function handleDelete(job) {
    if (!window.confirm(`Delete the crawl of ${hostnameOf(job.url)}?`)) return;
    try {
      await api.deleteJob(job.id);
      toast.success('Crawl deleted');
      refresh();
    } catch (err) {
      toast.error('Delete failed', { description: err.message });
    }
  }

  return (
    <>
      <PageHeader
        title="Crawl history"
        description="Every crawl run in this workspace. Results are kept in memory until the server restarts."
      />
      {error && <p className="mb-4 text-sm text-red-600">{error}</p>}
      {loading ? (
        <Skeleton className="h-72 rounded-xl" />
      ) : jobs?.length ? (
        <div className="rounded-xl bg-card">
          <JobsTable jobs={jobs} onDelete={handleDelete} />
        </div>
      ) : (
        <EmptyState
          icon={History}
          title="No crawls yet"
          description="Your crawl history will appear here."
          action={
            <Button asChild>
              <Link to="/crawl/new">
                <Plus /> Start a crawl
              </Link>
            </Button>
          }
        />
      )}
    </>
  );
}
