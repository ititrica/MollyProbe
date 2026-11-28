export function publicAddress(raw: string) {
  try {
    const url = new URL(raw);
    const prefix = url.pathname.split(/\/v1(?:beta\d*)?(?:\/|$)/i)[0].replace(/\/(?:chat\/completions|responses|messages|models)\/?$/, '').replace(/\/$/, '');
    return url.origin + prefix;
  } catch { return '—'; }
}
