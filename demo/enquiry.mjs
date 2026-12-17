import { randomBytes } from 'node:crypto';
import { readJson, error } from './request.mjs';
import { requireFields } from './custom-input.mjs';
import { secureUrl } from './ledger.mjs';

export function enquiries(env, send = fetch, clock = Date.now) {
  const url = secureUrl(env.ENQUIRY_URL);
  const policy = secureUrl(env.ENQUIRY_PRIVACY_URL);
  const recipient = env.ENQUIRY_RECIPIENT;
  const secret = env.ENQUIRY_TOKEN;
  const text = (v, n) => typeof v === 'string' && v.trim() && v.length <= n && !/[\x00-\x1f\x7f]/.test(v);
  // Only the verified display name and notice may reach the public availability response.
  const enabled = Boolean(
    env.ENQUIRY_VERIFIED === '1' &&
    url &&
    policy &&
    text(recipient, 100) &&
    typeof secret === 'string' &&
    secret.length >= 24 &&
    /^[A-Za-z0-9._~+/-]+=*$/.test(secret) &&
    policy.href !== url.href &&
    !recipient.includes(url.href) &&
    !recipient.includes(secret) &&
    !policy.href.includes(secret)
  );
  const publicInfo = enabled ? { enabled, recipient, policy: policy.href } : { enabled };
  const challenges = new Map();
  const invalid = () => error(400, 'Check the fields and consent, then reopen the form if it has expired.');
  return {
    publicInfo,
    async handle(req) {
      if (!enabled) throw error(503, 'Enquiry delivery has not been configured.');
      const body = await readJson(req, 2048);
      const now = clock();
      for (const [nonce, time] of challenges) if (now - time >= 900000) challenges.delete(nonce);
      if (req.url === '/enquiry/start') {
        requireFields(body, []);
        if (challenges.size >= 200) throw error(429, 'Please try again later.');
        const nonce = randomBytes(24).toString('hex');
        challenges.set(nonce, now);
        return { nonce };
      }
      requireFields(body, ['nonce', 'type', 'email', 'company', 'market', 'interest', 'consent', 'website']);
      const { nonce, type, email, company, market, interest, consent, website } = body;
      if (
        !challenges.has(nonce) ||
        now - challenges.get(nonce) < 2000 ||
        website !== '' ||
        consent !== true ||
        !['pilot', 'sales'].includes(type) ||
        !['USA', 'UK'].includes(market) ||
        !['Capacity', 'Purchasing', 'Rate risk', 'Verification', 'Custom trial', 'Other'].includes(
          interest
        ) ||
        !text(company, 80) ||
        !text(email, 160) ||
        !/^[-a-zA-Z0-9._+]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(email)
      )
        throw invalid();
      challenges.delete(nonce);
      try {
        const response = await send(url, {
          method: 'POST',
          redirect: 'error',
          signal: AbortSignal.timeout(5000),
          headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer ' + secret,
            'Idempotency-Key': nonce,
          },
          body: JSON.stringify({ type, email, company, market, interest, consent }),
        });
        if (!response.ok || (await response.json()).accepted !== true) throw Error();
        return { accepted: true };
      } catch {
        throw error(502, 'Delivery could not be confirmed. Reopen the form to try again.');
      }
    },
  };
}
