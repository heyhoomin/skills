// Pure helpers: no I/O.

/** owner/repo from a git remote URL (https, ssh, or a proxy path). */
export function parseRepo(remoteUrl) {
  const m = /[/:]([^/:]+)\/([^/]+?)(?:\.git)?\/?$/.exec(remoteUrl.trim());
  if (!m) throw new Error(`can't read owner/repo from remote "${remoteUrl}"`);
  return { owner: m[1], repo: m[2] };
}
