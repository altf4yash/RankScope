import { Link } from 'react-router-dom';
import { PageTitle } from '@/components/shell';
import { useAuth } from '@/lib/auth';
import { FEATURES } from '@/lib/features';
import { cn } from '@/lib/utils';

/**
 * One Settings screen for the whole app, in sections. Automation is per site and open to everyone who
 * may see it; the keys (SEO, Marketing, AI) and Users are admins', with sign-in inside the app.
 */

export const SETTINGS_SECTIONS = [
  { id: 'automation', label: 'Automation', admin: false },
  { id: 'seo', label: 'SEO', admin: true },
  { id: 'marketing', label: 'Marketing', admin: true },
  { id: 'ai', label: 'AI', admin: true },
  { id: 'calling', label: 'AI calling', admin: true, feature: 'calling' },
  { id: 'n8n', label: 'n8n', admin: true },
  { id: 'users', label: 'Users', admin: true },
];

export const sectionHref = (id) => (id === 'automation' ? '/settings' : `/settings?section=${id}`);

export function SettingsHeader({ section, description, actions }) {
  const { appMode, can } = useAuth();
  const visible = SETTINGS_SECTIONS.filter((entry) => (!entry.admin || (appMode && can('admin'))) && (!entry.feature || FEATURES[entry.feature]));
  return (
    <div className="space-y-3">
      <PageTitle title="Settings" description={description} actions={actions} />
      {visible.length > 1 && (
        // The line under the tabs is an inset shadow, not a border the tabs overlap by a pixel: that overlap
        // made the row taller than itself, and the browser showed a vertical scrollbar beside it. The row
        // still scrolls sideways on a phone, without a visible scrollbar
        <nav
          className="-mt-1 flex gap-1 overflow-x-auto overflow-y-hidden shadow-[inset_0_-1px_0_var(--color-border)] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          aria-label="Settings sections"
        >
          {visible.map((entry) => (
            <Link
              key={entry.id}
              to={sectionHref(entry.id)}
              aria-current={entry.id === section ? 'page' : undefined}
              className={cn(
                'shrink-0 border-b-2 px-3 py-1.5 text-[13px] font-medium transition-colors',
                entry.id === section ? 'border-primary text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground',
              )}
            >
              {entry.label}
            </Link>
          ))}
        </nav>
      )}
    </div>
  );
}
