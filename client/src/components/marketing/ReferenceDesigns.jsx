import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Loader2, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { confirmAction } from '@/components/confirm';
import { api } from '@/lib/api';
import { useBlockedReason } from '@/lib/auth';
import { timeAgo } from '@/lib/format';
import { cn } from '@/lib/utils';
import { DropZone } from './ManualMaker';

const MAX = 8;

/**
 * Brand kit → Design references: agency posts the brand admires. Each is read once by a model that can see
 * (about 2¢) into its design recipe (layout, typography, light, colour, ornaments, mood; never its words), and the
 * art director designs new posts to that standard, as do the Manual tab's prompts.
 */
export function ReferenceDesigns({ siteId }) {
  const [references, setReferences] = useState(null);
  const [open, setOpen] = useState(null);
  const [removing, setRemoving] = useState(null);
  const blocked = useBlockedReason('write');

  const load = useCallback(() => {
    api
      .designReferences(siteId)
      .then(setReferences)
      .catch((err) => {
        setReferences([]);
        toast.error(err.message);
      });
  }, [siteId]);
  useEffect(load, [load]);

  const added = (reference) => {
    toast.success(`Learned: ${reference.name}`);
    setOpen(reference.id);
    load();
  };
  const onFile = async (file, onProgress) => {
    if (!file.type.startsWith('image/')) return toast.error('Choose a picture of the post (JPEG, PNG or WebP).');
    try {
      added(await api.addDesignReference(siteId, file, onProgress));
    } catch (err) {
      toast.error(err.message);
    }
  };
  const onLink = async (url) => {
    try {
      added(await api.addDesignReferenceLink(siteId, url));
    } catch (err) {
      toast.error(err.message, { duration: 9000 });
    }
  };
  const remove = async (reference) => {
    if (!(await confirmAction({ title: 'Remove this reference design?', description: 'New designs stop following it. Posts already designed keep their pictures.', confirmLabel: 'Remove' }))) return;
    setRemoving(reference.id);
    try {
      setReferences(await api.removeDesignReference(siteId, reference.id));
    } catch (err) {
      toast.error(err.message);
    } finally {
      setRemoving(null);
    }
  };

  const full = (references?.length ?? 0) >= MAX;
  return (
    <div className="max-w-3xl space-y-4 p-4">
      <div className="space-y-1">
        <h3 className="text-[13px] font-medium">Design references</h3>
        <p className="text-xs text-muted-foreground">
          Add posts whose design you want yours to match, such as an agency's festival greeting or a tips post. Each one is read once (about 2¢) into its
          design recipe: layout, type, light, colour and small details, never its words. New AI designs and the Manual tab's prompts then follow the recipe
          that fits each post best.
        </p>
      </div>

      {!full && (
        <DropZone
          title={references?.length ? 'Add another reference post' : 'Add a reference post'}
          disabled={Boolean(blocked) || references === null}
          onFile={onFile}
          onLink={onLink}
        />
      )}
      {full && <p className="text-xs text-muted-foreground">{MAX} references is the most. Remove one to add another.</p>}

      {references === null ? (
        <div className="flex items-center gap-2 text-[13px] text-muted-foreground">
          <Loader2 className="size-4 animate-spin" /> Loading
        </div>
      ) : references.length === 0 ? (
        <p className="text-[13px] text-muted-foreground">No references yet. Until you add some, the art director follows its own examples.</p>
      ) : (
        <ul className="space-y-3">
          {references.map((reference) => {
            const shown = open === reference.id;
            return (
              <li key={reference.id} className="flex min-w-0 gap-3 rounded-lg border p-3">
                <a href={reference.url} target="_blank" rel="noreferrer" className="shrink-0">
                  <img src={reference.url} alt="" className="h-28 w-[5.6rem] rounded-md border bg-muted object-cover" />
                </a>
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="flex min-w-0 items-start gap-2">
                    <div className="min-w-0 flex-1">
                      <p className="text-[13px] font-medium [overflow-wrap:anywhere]">{reference.name}</p>
                      <p className="text-xs text-muted-foreground">
                        {reference.format ? `${reference.format.replace(/-/g, ' ')} · ` : ''}added {timeAgo(reference.at)}
                      </p>
                    </div>
                    <Button size="sm" variant="ghost" className="h-8 shrink-0 text-muted-foreground" needs="write" disabled={removing === reference.id} onClick={() => remove(reference)}>
                      {removing === reference.id ? <Loader2 className="animate-spin" /> : <Trash2 />} Remove
                    </Button>
                  </div>
                  <div className="rounded-md bg-muted/50 p-2.5 text-[12.5px] leading-relaxed">
                    <p className={cn('whitespace-pre-wrap [overflow-wrap:anywhere]', !shown && 'line-clamp-3')}>{reference.recipe}</p>
                    <button type="button" className="mt-1 text-xs font-medium text-primary hover:underline" onClick={() => setOpen(shown ? null : reference.id)}>
                      {shown ? 'Show less' : 'Show the recipe'}
                    </button>
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
