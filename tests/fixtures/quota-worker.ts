// Test-only Cloudflare Free external subrequest accounting. Miniflare does not
// enforce production quotas; each real queue alarm needs its own counter.
import { AsyncLocalStorage } from 'node:async_hooks';
import { ProbeQueue as Queue } from '../../server/queue';
export { default } from '../../server/index';

const invocation = new AsyncLocalStorage<{ requests: number }>();
const externalFetch = globalThis.fetch;
globalThis.fetch = ((input, init) => {
  const current = invocation.getStore();
  if (current && ++current.requests > 50) throw new Error('Too many subrequests.');
  return externalFetch(input, init);
}) as typeof fetch;

export class ProbeQueue extends Queue {
  override alarm() {
    return invocation.run({ requests: 0 }, () => super.alarm());
  }
}
