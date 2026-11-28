// SPDX-License-Identifier: AGPL-3.0-only
/** Preserve a supplied v1/v1beta root; otherwise use the conventional v1 path. */
export function endpoint(base: string, resource: string) {
  const root=base.replace(/\/$/, '');
  return `${root}${/\/v1(?:beta)?$/.test(root) ? '' : '/v1'}/${resource}`;
}
