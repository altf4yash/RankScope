import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { AlertTriangle, Loader2, LogIn, ScanSearch } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/skeleton';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';

/**
 * Sign-in inside the app (IDENTITY_MODE=app): the gate in front of every screen, choosing your own password,
 * the pages an invite or a reset link opens, and changing your own password.
 */

const ROLE_WORDS = {
  admin: 'Admin: everything, including people, connections and settings',
  approver: 'Approver: writes, approves and publishes',
  editor: 'Editor: writes content, runs tools, works leads and links',
  viewer: 'Viewer: reads everything, changes nothing',
};

const fieldClass = 'h-9 w-full rounded-md border border-input bg-background px-3 text-sm';

function Shell({ title, description, children }) {
  return (
    <div className="flex min-h-svh items-center justify-center bg-muted/30 px-4 py-10">
      <div className="w-full max-w-sm space-y-5">
        <div className="flex items-center gap-2.5">
          <div className="flex size-8 items-center justify-center rounded-md bg-primary text-primary-foreground">
            <ScanSearch className="size-4" />
          </div>
          <div className="leading-tight">
            <div className="text-sm font-semibold tracking-tight">RankScope</div>
            <div className="text-[10px] uppercase tracking-wider text-muted-foreground">SEO · AEO · GEO</div>
          </div>
        </div>
        <div className="space-y-4 rounded-xl border bg-card p-6 shadow-sm">
          <div className="space-y-1">
            <h1 className="text-lg font-semibold">{title}</h1>
            {description && <p className="text-sm text-muted-foreground">{description}</p>}
          </div>
          {children}
        </div>
      </div>
    </div>
  );
}

function Field({ id, label, hint, ...props }) {
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      <input id={id} className={fieldClass} {...props} />
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

function Problem({ children }) {
  if (!children) return null;
  return (
    <p role="alert" className="flex items-start gap-1.5 rounded-md bg-red-500/10 p-2 text-sm text-red-600 dark:text-red-400">
      <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
      {children}
    </p>
  );
}

/** Runs a form's work, showing its error in the form rather than a toast that disappears. */
function useSubmit(work) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const submit = async (event) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, submit };
}

function SignIn() {
  const { refresh } = useAuth();
  const [form, setForm] = useState({ username: '', password: '' });
  const { busy, error, submit } = useSubmit(async () => {
    await api.login(form);
    await refresh();
  });
  return (
    <Shell title="Sign in" description="Use the username and password your admin set up with you.">
      <form className="space-y-3" onSubmit={submit}>
        <Field id="username" label="Username" autoComplete="username" autoFocus required value={form.username} onChange={(event) => setForm({ ...form, username: event.target.value })} />
        <Field id="password" label="Password" type="password" autoComplete="current-password" required value={form.password} onChange={(event) => setForm({ ...form, password: event.target.value })} />
        <Problem>{error}</Problem>
        <Button type="submit" className="w-full" disabled={busy}>
          {busy ? <Loader2 className="animate-spin" /> : <LogIn />} Sign in
        </Button>
      </form>
      <p className="text-xs text-muted-foreground">Forgot your password? Ask an admin for a reset link.</p>
    </Shell>
  );
}

/**
 * The default admin, or someone whose password an admin set: they choose their own before anything
 * else opens (the server refuses every other request until they do).
 */
function ChooseNewPassword() {
  const { actor, refresh, signOut } = useAuth();
  const [form, setForm] = useState({ current: '', next: '', again: '' });
  const set = (key) => (event) => setForm({ ...form, [key]: event.target.value });
  const { busy, error, submit } = useSubmit(async () => {
    if (form.next !== form.again) throw new Error('The two new passwords are not the same.');
    await api.changePassword({ current: form.current, next: form.next });
    toast.success('Password changed. Welcome.');
    await refresh();
  });
  return (
    <Shell title="Choose your password" description={`Signed in as ${actor?.name ?? 'you'}. The password you used was a starting one; pick your own to continue.`}>
      <form className="space-y-3" onSubmit={submit}>
        <Field id="current-password" label="Password you signed in with" type="password" autoComplete="current-password" required value={form.current} onChange={set('current')} />
        <Field id="new-password" label="New password" type="password" autoComplete="new-password" required minLength={10} value={form.next} onChange={set('next')} hint="At least 10 characters." />
        <Field id="again-password" label="New password again" type="password" autoComplete="new-password" required minLength={10} value={form.again} onChange={set('again')} />
        <Problem>{error}</Problem>
        <Button type="submit" className="w-full" disabled={busy}>
          {busy && <Loader2 className="animate-spin" />} Save and continue
        </Button>
      </form>
      <button type="button" className="text-xs text-muted-foreground hover:text-foreground" onClick={() => signOut()}>
        Sign out instead
      </button>
    </Shell>
  );
}

/** Every screen behind it needs a signed-in person when sign-in is inside the app. */
export function AuthGate({ children }) {
  const { state } = useAuth();
  if (!state) return <Skeleton className="m-6 h-96 rounded-lg" />;
  if (state.mode !== 'app') return children;
  if (!state.signedIn) return <SignIn />;
  return state.mustChangePassword ? <ChooseNewPassword /> : children;
}

/** The page an invite link (`/join`) or a reset link (`/reset-password`) opens. */
function LinkPage({ kind }) {
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  const navigate = useNavigate();
  const { refresh } = useAuth();
  const [link, setLink] = useState(null);
  const [problem, setProblem] = useState(null);
  const [form, setForm] = useState({ username: '', displayName: '', password: '' });
  const set = (key) => (event) => setForm({ ...form, [key]: event.target.value });

  useEffect(() => {
    api.describeLink(token).then(setLink).catch((err) => setProblem(err.message));
  }, [token]);

  const { busy, error, submit } = useSubmit(async () => {
    await api.useLink({ token, ...form });
    await refresh();
    toast.success(kind === 'reset' ? 'Password set. You are signed in.' : 'Welcome. You are signed in.');
    navigate('/', { replace: true });
  });

  if (problem) {
    return (
      <Shell title={kind === 'reset' ? 'Reset link' : 'Invite link'}>
        <Problem>{problem}</Problem>
      </Shell>
    );
  }
  if (!link) return <Skeleton className="m-6 h-64 rounded-lg" />;
  const reset = link.kind === 'reset';
  return (
    <Shell title={reset ? `New password for ${link.username}` : 'Join RankScope'} description={reset ? 'Choose a new password. Your other sessions have been signed out.' : ROLE_WORDS[link.role]}>
      <form className="space-y-3" onSubmit={submit}>
        {!reset && (
          <>
            <Field id="username" label="Choose a username" autoComplete="username" required value={form.username} onChange={set('username')} hint="Letters, numbers, dots and dashes." />
            <Field id="name" label="Your name" autoComplete="name" value={form.displayName} onChange={set('displayName')} />
          </>
        )}
        <Field id="password" label="Password" type="password" autoComplete="new-password" required minLength={10} value={form.password} onChange={set('password')} hint="At least 10 characters." />
        <Problem>{error}</Problem>
        <Button type="submit" className="w-full" disabled={busy}>
          {busy && <Loader2 className="animate-spin" />} {reset ? 'Set password' : 'Create my account'}
        </Button>
      </form>
    </Shell>
  );
}

export const JoinPage = () => <LinkPage kind="invite" />;
export const ResetPasswordPage = () => <LinkPage kind="reset" />;

export function ChangePasswordDialog({ open, onClose }) {
  const [form, setForm] = useState({ current: '', next: '' });
  const { busy, error, submit } = useSubmit(async () => {
    await api.changePassword(form);
    toast.success('Password changed');
    setForm({ current: '', next: '' });
    onClose();
  });
  return (
    <Dialog open={open} onOpenChange={(value) => !value && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Change password</DialogTitle>
          <DialogDescription>At least 10 characters.</DialogDescription>
        </DialogHeader>
        <form className="space-y-3" onSubmit={submit}>
          <Field id="current-password" label="Current password" type="password" autoComplete="current-password" required value={form.current} onChange={(event) => setForm({ ...form, current: event.target.value })} />
          <Field id="new-password" label="New password" type="password" autoComplete="new-password" required minLength={10} value={form.next} onChange={(event) => setForm({ ...form, next: event.target.value })} />
          <Problem>{error}</Problem>
          <Button type="submit" disabled={busy}>
            {busy && <Loader2 className="animate-spin" />} Change password
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export { ROLE_WORDS };
