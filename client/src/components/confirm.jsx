import { useEffect, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';

/**
 * One confirmation popup for the whole app: anything that deletes, removes or cannot be undone asks first.
 *
 *   if (!(await confirmAction({ title: 'Delete this piece?', description: '…', confirmLabel: 'Delete' }))) return;
 *
 * `ConfirmHost` is mounted once (App); `confirmAction` can be called from anywhere, no hook needed. Before
 * the host mounts it falls back to the browser's own confirm, so nothing is ever deleted unasked.
 */

let open = null;

/** Asks for confirmation. Resolves true when confirmed, false when cancelled or dismissed. */
export function confirmAction({ title, description = null, confirmLabel = 'Delete', destructive = true } = {}) {
  if (!open) return Promise.resolve(window.confirm([title, description].filter(Boolean).join('\n\n')));
  return new Promise((resolve) => open({ title, description, confirmLabel, destructive, resolve }));
}

export function ConfirmHost() {
  const [request, setRequest] = useState(null);

  useEffect(() => {
    open = setRequest;
    return () => {
      open = null;
    };
  }, []);

  const close = (answer) => {
    request?.resolve(answer);
    setRequest(null);
  };

  return (
    <Dialog open={Boolean(request)} onOpenChange={(isOpen) => !isOpen && close(false)}>
      <DialogContent className="sm:max-w-md" showCloseButton={false}>
        <DialogHeader>
          <div className="flex items-start gap-3">
            {request?.destructive && (
              <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full bg-red-500/10 text-red-600 dark:text-red-400">
                <AlertTriangle className="size-4" />
              </span>
            )}
            <div className="min-w-0 space-y-1.5 text-left">
              <DialogTitle>{request?.title}</DialogTitle>
              {request?.description && <DialogDescription>{request.description}</DialogDescription>}
            </div>
          </div>
        </DialogHeader>
        <DialogFooter className="gap-2 sm:gap-2">
          <Button variant="outline" size="sm" onClick={() => close(false)}>
            Cancel
          </Button>
          <Button variant={request?.destructive ? 'destructive' : 'default'} size="sm" autoFocus onClick={() => close(true)}>
            {request?.confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
