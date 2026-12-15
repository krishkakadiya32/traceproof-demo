import { configuredLedger } from './ledger.mjs';

// Explicit operator command. Never invoked at build, startup or during unit tests.
// This is a read-only catalog check. It does not create a customer or use a slot.
const ledger = process.env.DATABASE_URL && configuredLedger(process.env);
try {
  if (!ledger?.ready || !(await ledger.ready())) throw Error();
  console.log('PASS: PostgreSQL TLS, restricted login, persistent trial table and reviewed function.');
} catch {
  console.error(
    'FAIL: Check DATABASE_URL, conflicting trial settings, TLS, migrations and role permissions.'
  );
  process.exitCode = 1;
} finally {
  await ledger?.close?.();
}
