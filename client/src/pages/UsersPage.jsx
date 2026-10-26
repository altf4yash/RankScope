import { useCallback, useEffect, useState } from 'react';
import { Copy, KeyRound, Link2, Loader2, LogOut, ShieldCheck, UserPlus, X } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/skeleton';
import { ChangePasswordDialog } from '@/components/auth/AuthScreens';
import { AccessEditor, accessBody, accessProblem, accessText, editableAccess, NEW_ACCESS } from '@/components/settings/AccessEditor';
import { useSites } from '@/hooks/useSites';
import { SectionGroups } from '@/pages/AppSettingsPage';
import { Panel, PanelHeader } from '@/components/shell';
import { SettingsHeader } from '@/components/settings/SettingsHeader';
import { EmptyState } from '@/components/shared';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { timeAgo } from '@/lib/format';
import { cn } from '@/lib/utils';
import { confirmAction } from '@/components/confirm';

/**
 * Who can sign in, and as what (admins only; IDENTITY_MODE=app). An admin adds people with a starting
 * password or an invite link, and can set anyone's password. Invites and resets are one-use links to
 * copy and send: the app sends no email.
 */

const field = 'h-8 rounded-md border border-input bg-background px-2 text-[13px]';

async function copy(text) {
  try {
    await navigator.clipboard.writeText(text);
    toast.success('Link copied');
  } catch {
    toast.error('Could not copy; select the link instead');
  }
}

/** A link shown once: only its hash is stored, so it cannot be shown again later. */
function LinkDialog({ link, onClose }) {
  return (
    <Dialog open={Boolean(link)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{link?.title}</DialogTitle>
          <DialogDescription>Send it yourself (WhatsApp, email, chat). It works once and is shown only now.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <p className="break-all rounded-md bg-muted/50 p-2 font-mono text-xs">{link?.url}</p>
          <Button size="sm" onClick={() => copy(link.url)}>
            <Copy /> Copy link
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** A password an admin sets for someone: it works at once, and their sessions end. */
function SetPasswordDialog({ user, onClose, onSaved }) {
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async (event) => {
    event.preventDefault();
    setBusy(true);
    try {
      await api.setUserPassword(user.id, { password });
      toast.success(`Password set for ${user.username}`);
      setPassword('');
      onSaved();
      onClose();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={Boolean(user)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Set a password for {user?.displayName || user?.username}</DialogTitle>
          <DialogDescription>Their current sessions end now, and a lockout is lifted. Tell them the new password yourself.</DialogDescription>
        </DialogHeader>
        <form className="space-y-3" onSubmit={save}>
          <div className="space-y-1.5">
            <label htmlFor="set-password" className="text-sm font-medium">New password</label>
            <input id="set-password" type="text" autoComplete="off" required minLength={10} value={password} onChange={(event) => setPassword(event.target.value)} className={cn(field, 'h-9 w-full font-mono')} />
            <p className="text-xs text-muted-foreground">At least 10 characters.</p>
          </div>
          <Button type="submit" size="sm" disabled={busy || password.length < 10}>
            {busy && <Loader2 className="animate-spin" />} Set password
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** A person's access, changed in a dialog: super admin, or a level per module for all or chosen sites. */
function AccessDialog({ user, sites, onClose, onSaved }) {
  const [value, setValue] = useState(() => editableAccess(user?.access));
  const [busy, setBusy] = useState(false);
  const problem = accessProblem(value);
  const save = async () => {
    setBusy(true);
    try {
      await api.updateUser(user.id, accessBody(value));
      toast.success(`Access saved for ${user.displayName || user.username}`);
      onSaved();
      onClose();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={Boolean(user)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Access for {user?.displayName || user?.username}</DialogTitle>
          <DialogDescription>
            What they can open and do. It applies from their next click; nobody is signed out.
            {user?.fromPanel ? ' They sign in with the panel, so their modules are saved to the panel too (super admin stays here).' : ''}
          </DialogDescription>
        </DialogHeader>
        <AccessEditor value={value} onChange={setValue} sites={sites} disabled={busy} />
        {problem && <p className="text-xs text-amber-700 dark:text-amber-400">{problem}</p>}
        <div className="flex justify-end gap-2">
          <Button size="sm" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button size="sm" disabled={busy || Boolean(problem)} onClick={save}>
            {busy && <Loader2 className="animate-spin" />} Save access
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** Adding someone: with a starting password you give them, or with an invite link they open. */
function AddPerson({ busy, run, onLink, sites }) {
  const [how, setHow] = useState('password');
  const [form, setForm] = useState({ username: '', displayName: '', email: '', password: '' });
  const [access, setAccess] = useState(NEW_ACCESS);
  const set = (key) => (event) => setForm({ ...form, [key]: event.target.value });
  const problem = accessProblem(access);

  const submit = async (event) => {
    event.preventDefault();
    if (problem) return;
    if (how === 'password') {
      const out = await run('add', () => api.addUser({ ...form, ...accessBody(access), email: form.email || null }), `${form.username} added`);
      if (out) setForm({ ...form, username: '', displayName: '', email: '', password: '' });
    } else {
      const out = await run('invite', () => api.inviteUser({ ...accessBody(access), email: form.email || null }));
      if (out) {
        onLink({ title: 'Invite link', url: out.link });
        setForm({ ...form, email: '' });
      }
    }
  };

  return (
    <Panel>
      <PanelHeader
        title="Add someone"
        actions={
          <div className="flex rounded-md bg-muted p-0.5 text-xs">
            {[
              ['password', 'With a password'],
              ['invite', 'With an invite link'],
            ].map(([id, label]) => (
              <button key={id} type="button" onClick={() => setHow(id)} className={cn('rounded px-2 py-1 font-medium', how === id ? 'bg-background shadow-sm' : 'text-muted-foreground')}>
                {label}
              </button>
            ))}
          </div>
        }
      />
      <form className="space-y-3 p-4" onSubmit={submit}>
        {how === 'password' ? (
          <>
            <div className="grid gap-2 sm:grid-cols-3">
              <input aria-label="Username" placeholder="Username" required autoComplete="off" value={form.username} onChange={set('username')} className={cn(field, 'w-full')} />
              <input aria-label="Name" placeholder="Name (optional)" value={form.displayName} onChange={set('displayName')} className={cn(field, 'w-full')} />
              <input aria-label="Email (optional)" placeholder="Email (optional)" value={form.email} onChange={set('email')} className={cn(field, 'w-full')} />
            </div>
            <input aria-label="Password" placeholder="Password (10+ characters)" required minLength={10} autoComplete="off" value={form.password} onChange={set('password')} className={cn(field, 'w-full font-mono')} />
          </>
        ) : (
          <input aria-label="Their email (optional)" placeholder="Their email (optional, for your records)" value={form.email} onChange={set('email')} className={cn(field, 'w-full')} />
        )}
        <AccessEditor value={access} onChange={setAccess} sites={sites} disabled={Boolean(busy)} />
        {problem && <p className="text-xs text-amber-700 dark:text-amber-400">{problem}</p>}
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-xs text-muted-foreground">
            {how === 'password' ? 'Tell them the username and password yourself; the app sends no email.' : 'They choose their username and password. The link works once, for 7 days.'}
          </p>
          <Button type="submit" size="sm" className="h-8 shrink-0" disabled={Boolean(busy) || Boolean(problem)}>
            {busy === 'add' || busy === 'invite' ? <Loader2 className="animate-spin" /> : <UserPlus />} {how === 'password' ? 'Add user' : 'Make invite link'}
          </Button>
        </div>
      </form>
    </Panel>
  );
}

/** The Users section of Settings. */
export function UsersSection() {
  const { appMode, can, actor } = useAuth();
  const [data, setData] = useState(null);
  const [link, setLink] = useState(null);
  const [settingFor, setSettingFor] = useState(null);
  const [changingOwn, setChangingOwn] = useState(false);
  const [busy, setBusy] = useState(null);
  const [editingAccess, setEditingAccess] = useState(null);
  const { sites: siteList } = useSites();
  const sites = siteList ?? [];

  const load = useCallback(async () => {
    try {
      setData(await api.users());
    } catch (err) {
      toast.error(err.message);
    }
  }, []);

  useEffect(() => {
    if (appMode && can('admin')) load();
  }, [appMode, can, load]);

  const run = async (name, work, success) => {
    setBusy(name);
    try {
      const out = await work();
      if (success) toast.success(success);
      await load();
      return out;
    } catch (err) {
      toast.error(err.message);
      return null;
    } finally {
      setBusy(null);
    }
  };

  if (!appMode) {
    return (
      <>
        <SettingsHeader section="users" />
        <EmptyState title="Sign-in is handled by the server's login" description='Set IDENTITY_MODE=app in server/.env and restart. The first sign-in is Admin / Admin@123, which must be changed at once.' />
      </>
    );
  }
  if (!can('admin')) {
    return (
      <>
        <SettingsHeader section="users" />
        <EmptyState title="Admins only" description="Ask an admin to change roles or invite people." />
      </>
    );
  }
  if (!data) {
    return (
      <div className="space-y-4">
        <SettingsHeader section="users" />
        <Skeleton className="h-96 rounded-lg" />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <SettingsHeader section="users" description="Who can sign in, and what they can do" />

      <AddPerson busy={busy} run={run} onLink={setLink} sites={sites} />

      <Panel>
        <PanelHeader
          info="Each person gets a level per module (View, Edit, Approve, Manage) for all sites or chosen ones. A super admin has everything, including people, keys and sites."
          title={`People (${data.users.length})`}
        />
        <ul className="divide-y">
          {data.users.map((user) => {
            const me = user.id === actor?.id;
            return (
              <li key={user.id} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="truncate text-[13px] font-semibold">{user.displayName || user.username}</span>
                    <span className="text-xs text-muted-foreground">@{user.username}</span>
                    {me && <span className="rounded bg-primary/10 px-1.5 text-[10px] text-primary">you</span>}
                    {user.status === 'disabled' && <span className="rounded bg-red-500/10 px-1.5 text-[10px] text-red-600 dark:text-red-400">disabled</span>}
                    {!user.hasPassword && !user.fromPanel && <span className="rounded bg-amber-500/10 px-1.5 text-[10px] text-amber-700 dark:text-amber-400">no password yet</span>}
                    {user.hasPassword && user.mustChangePassword && <span className="rounded bg-muted px-1.5 text-[10px] text-muted-foreground">default password: not changed yet</span>}
                    {user.locked && <span className="rounded bg-amber-500/10 px-1.5 text-[10px] text-amber-700 dark:text-amber-400">locked for now</span>}
                    {user.fromPanel && <span className="rounded bg-violet-500/10 px-1.5 text-[10px] text-violet-700 dark:text-violet-300">panel sign-in</span>}
                  </div>
                  <div className="text-xs text-muted-foreground">{user.lastSeenAt ? `Last seen ${timeAgo(user.lastSeenAt)}` : 'Not signed in yet'}{user.email ? ` · ${user.email}` : ''}</div>
                  <div className="text-xs [overflow-wrap:anywhere]">{accessText(user.access, sites)}</div>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <Button size="sm" variant="outline" className="h-8" disabled={Boolean(busy) || me} title={me ? 'Another super admin changes yours' : undefined} onClick={() => setEditingAccess(user)}>
                    <ShieldCheck className="size-3.5" /> Access
                  </Button>
                  {/* A panel user's password is the panel's: no reset link or set password here */}
                  {!user.fromPanel && <Button
                    size="sm"
                    variant="outline"
                    className="h-8"
                    disabled={Boolean(busy)}
                    title="A one-use link to set a new password; their sessions end now"
                    onClick={async () => {
                      if (!(await confirmAction({ title: `Make a password link for ${user.username}?`, description: 'They are signed out everywhere now, and sign in again with the link. It works once.', confirmLabel: 'Make the link', destructive: false }))) return;
                      const out = await run(`reset-${user.id}`, () => api.resetUser(user.id));
                      if (out) setLink({ title: `Password link for ${user.username}`, url: out.link });
                    }}
                  >
                    <Link2 className="size-3.5" /> Reset link
                  </Button>}
                  {me && (
                    <Button size="sm" variant="outline" className="h-8" disabled={Boolean(busy)} title="Asks for your current password" onClick={() => setChangingOwn(true)}>
                      <KeyRound className="size-3.5" /> Change password
                    </Button>
                  )}
                  {!me && (
                    <>
                      {!user.fromPanel && (
                        <Button size="sm" variant="outline" className="h-8" disabled={Boolean(busy)} title="Set a new password for them now" onClick={() => setSettingFor(user)}>
                          <KeyRound className="size-3.5" /> Set password
                        </Button>
                      )}
                      <Button size="sm" variant="ghost" className="h-8" disabled={Boolean(busy)} title="End every session this person has" onClick={() => run(`out-${user.id}`, () => api.signOutUser(user.id), 'Signed out everywhere')}>
                        <LogOut className="size-3.5" /> Sign out
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        className={cn('h-8', user.status === 'active' && 'text-muted-foreground hover:text-destructive')}
                        disabled={Boolean(busy)}
                        onClick={() => run(`status-${user.id}`, () => api.updateUser(user.id, { status: user.status === 'active' ? 'disabled' : 'active' }), user.status === 'active' ? 'Disabled' : 'Enabled')}
                      >
                        {user.status === 'active' ? 'Disable' : 'Enable'}
                      </Button>
                    </>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </Panel>

      {data.invites.length > 0 && (
        <Panel>
          <PanelHeader title="Invites not used yet" />
          <ul className="divide-y">
            {data.invites.map((entry) => (
              <li key={entry.id} className="flex items-center gap-2 px-4 py-2 text-[13px]">
                <span className="min-w-0 flex-1 truncate">
                  {entry.email ?? 'Someone'}: <span className="font-medium">{entry.access ? accessText(entry.access, sites) : entry.role === 'admin' ? 'Super admin' : entry.role}</span>
                  <span className="text-xs text-muted-foreground"> · by {entry.createdBy} · expires {new Date(entry.expiresAt).toLocaleDateString('en-IN')}</span>
                </span>
                <Button size="icon" variant="ghost" className="size-7 text-muted-foreground hover:text-destructive" aria-label="Revoke invite" onClick={() => run(`revoke-${entry.id}`, () => api.revokeInvite(entry.id), 'Invite revoked')}>
                  <X className="size-3.5" />
                </Button>
              </li>
            ))}
          </ul>
        </Panel>
      )}

      {/* Panel staff sign in with their panel email and password (Settings group "panel") */}
      <SectionGroups section="users" />

      <LinkDialog link={link} onClose={() => setLink(null)} />
      <SetPasswordDialog user={settingFor} onClose={() => setSettingFor(null)} onSaved={load} />
      <AccessDialog key={editingAccess?.id ?? 'none'} user={editingAccess} sites={sites} onClose={() => setEditingAccess(null)} onSaved={load} />
      <ChangePasswordDialog open={changingOwn} onClose={() => setChangingOwn(false)} />
    </div>
  );
}
