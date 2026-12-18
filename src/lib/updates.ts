// "Update now": start the data refresh on GitHub and follow it until the new site is live.
// The site is public, so it never contains a GitHub key. Without a key, the button opens GitHub's
// "Run workflow" page (the owner is logged in there) and this code only *reads* public run status.
// Optionally the owner can save a fine-grained key (Actions: read & write on this repo only)
// in their own browser for one-tap updates; it is never sent anywhere except api.github.com.

export const REPO = (import.meta.env.VITE_GH_REPO as string | undefined) ?? 'mightyartz27-gif/dbl-team-forge';
const API = `https://api.github.com/repos/${REPO}`;
export const REFRESH_PAGE = `https://github.com/${REPO}/actions/workflows/refresh-data.yml`;

export interface Run { id: number; status: string; conclusion: string | null; created_at: string; html_url: string; event: string }
export class RateLimited extends Error {}

const TOKEN_KEY = 'dbl.ghToken';
export function getToken(): string | null { try { return localStorage.getItem(TOKEN_KEY); } catch { return null; } }
export function setToken(t: string | null) { try { t ? localStorage.setItem(TOKEN_KEY, t.trim()) : localStorage.removeItem(TOKEN_KEY); } catch { /* storage blocked */ } }

function headers(token?: string | null): HeadersInit {
  const h: Record<string, string> = { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' };
  if (token) h.Authorization = `Bearer ${token}`;
  return h;
}

/** Most recent run of a workflow file (public read, or with the saved key for a higher limit). */
export async function latestRun(workflow: 'refresh-data.yml' | 'deploy-pages.yml', token = getToken()): Promise<Run | null> {
  const r = await fetch(`${API}/actions/workflows/${workflow}/runs?per_page=1&_=${Date.now()}`, { headers: headers(token), cache: 'no-store' });
  if (r.status === 403 || r.status === 429) throw new RateLimited('GitHub limit reached');
  if (!r.ok) return null;
  const j = await r.json();
  return (j.workflow_runs?.[0] as Run) ?? null;
}

/** The data version currently in the repository (may be newer than this page). */
export async function repoMeta(): Promise<{ builtAt: string; fetchedAt: string; counts?: { characters: number } } | null> {
  try {
    const r = await fetch(`https://raw.githubusercontent.com/${REPO}/main/src/data/generated/meta.json?_=${Date.now()}`, { cache: 'no-store' });
    return r.ok ? await r.json() : null;
  } catch { return null; }
}

/** Start a full refresh with the saved key. Returns a message when it can't. */
export async function startWithToken(token: string): Promise<string | null> {
  const r = await fetch(`${API}/actions/workflows/refresh-data.yml/dispatches`, {
    method: 'POST', headers: { ...headers(token), 'Content-Type': 'application/json' },
    body: JSON.stringify({ ref: 'main', inputs: { mode: 'full' } }),
  });
  if (r.status === 204) return null;
  if (r.status === 401) return 'GitHub rejected the key (expired or mistyped). Remove it and add a new one.';
  if (r.status === 403 || r.status === 404) return 'This key can\'t start runs on this repository. It needs Repository access: only this repo, and Actions: Read and write.';
  return `GitHub answered ${r.status}. Try the GitHub page instead.`;
}

/** Reload past the browser's cached copy of the page (GitHub Pages caches HTML for 10 minutes). */
export function hardReload() {
  const u = new URL(window.location.href);
  u.searchParams.set('v', String(Date.now()));
  window.location.replace(u.toString());
}
