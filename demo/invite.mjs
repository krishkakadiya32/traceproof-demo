import { provision } from './ledger.mjs';
const [ref, rotation] = process.argv.slice(2);
if (
  !process.env.TRIAL_DB ||
  !ref ||
  process.env.RENDER ||
  process.env.NODE_ENV === 'production' ||
  (rotation && rotation !== '--rotate')
)
  throw Error(
    'Set TRIAL_DB to a protected local path and run node demo/invite.mjs CUSTOMER_REFERENCE [--rotate].'
  );
console.log(provision(process.env.TRIAL_DB, ref, rotation === '--rotate'));
