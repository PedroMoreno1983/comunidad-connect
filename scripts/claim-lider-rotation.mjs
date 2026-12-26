import { appendFileSync } from 'node:fs';

const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY: key, GITHUB_RUN_ID, GITHUB_OUTPUT,
  ROTATION_TICKET = '', GITHUB_RUN_ATTEMPT } = process.env;

// Re-running an old job must never consume another slot.
let allowed = false;
if (GITHUB_RUN_ATTEMPT === '1') {
  const response = await fetch(new URL('/rest/v1/rpc/claim_lider_rotation', SUPABASE_URL), {
    method: 'POST',
    headers: { apikey: key, Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
    body: JSON.stringify({ p_run: GITHUB_RUN_ID, p_ticket: ROTATION_TICKET }),
    signal: AbortSignal.timeout(15000),
    redirect: 'error',
  });
  if (!response.ok) throw new Error('Rotation gate HTTP ' + response.status);
  allowed = await response.json();
  if (typeof allowed !== 'boolean') throw new Error('Unexpected rotation gate response');
}
appendFileSync(GITHUB_OUTPUT, 'allowed=' + allowed + '\n');
console.log(allowed ? 'Lider rotation granted' : 'Lider rotation skipped before network access to store');
