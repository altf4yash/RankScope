/**
 * Resets an admin's password when nobody can sign in: run on the server, from the project folder.
 *
 *   npm run reset-admin                          Admin back to Admin@123 (must be changed at sign-in)
 *   npm run reset-admin -- --user=aniket         another account, made an admin, same password
 *   npm run reset-admin -- --password=Temp-1234  a different starting password
 *
 * Only someone with a shell on the server can run it, which is the point: the app itself offers no way
 * to reset a password without an admin. It reads DATABASE_URL from server/.env like the app does.
 */
import { closeStore, initStore } from '../src/store/index.js';
import { resetAdminPassword } from '../src/services/auth/index.js';

const args = Object.fromEntries(
  process.argv
    .slice(2)
    .filter((arg) => arg.startsWith('--'))
    .map((arg) => {
      const [key, ...rest] = arg.slice(2).split('=');
      return [key, rest.join('=')];
    }),
);

const store = await initStore();
if (store.kind !== 'mysql') {
  console.error('No database: DATABASE_URL is not set in server/.env, or MySQL is not reachable. Nothing was changed.');
  process.exit(1);
}

try {
  const { user, created, password } = await resetAdminPassword({ username: args.user || undefined, password: args.password || undefined });
  console.log(`${created ? 'Created' : 'Reset'} "${user.username}" (admin). Sign in with the password "${password}"; you will be asked to choose a new one.`);
  console.log('Its sessions were ended, and any lockout lifted.');
} catch (err) {
  console.error(`Could not reset: ${err.message}`);
  process.exitCode = 1;
} finally {
  await closeStore();
}
