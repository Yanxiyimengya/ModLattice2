const privateName = /(?:^|[._ -])(?:env|secrets?|credentials?|tokens?|passwords?|keys?|apikey|api_key|auth|config|private|cookies?|node_modules|id_rsa|id_ed25519|npmrc)(?:[._ -]|$)/i;
export function publicName(part: string) {
  return !!part && part.length <= 160 && !part.startsWith('.') && !part.includes('..') &&
    !/[. ]$|[\\/:*?"<>|\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/u.test(part) &&
    !privateName.test(part) && !/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(part);
}
export function projectPath(path: string) {
  const parts = path.split('/');
  return path.length <= 260 && parts.length <= 20 && parts.every(publicName) &&
    !/^(lattice|sources|dist|build|vendor|coverage)\//i.test(path);
}

// Validate the literal destination again in the host. Never resolve against the app origin.
export function webAddress(raw: unknown) {
  if (typeof raw !== 'string' || raw.length > 2048 || !/^https?:\/\/[^/]/i.test(raw) ||
    /[\s\\\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(raw)) return;
  try {
    const url = new URL(raw);
    if (!url.username && !url.password && url.href.length <= 2048) return url;
  } catch { /* Invalid links are displayed as text. */ }
}
