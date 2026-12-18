import { useCallback, useEffect, useRef, useState } from 'react';
import { getToken, hardReload, latestRun, RateLimited, REFRESH_PAGE, repoMeta, setToken, startWithToken, type Run } from '../lib/updates';
import { useStore } from '../state/store';
import { Button, Sheet } from './ui';

type Phase =
  | { k: 'idle' }
  | { k: 'waiting'; since: number }                 // GitHub page opened, waiting for the run to appear
  | { k: 'checking'; run: Run }                     // refresh running
  | { k: 'deploying'; run: Run | null; since: number } // new data committed, site being rebuilt
  | { k: 'ready' }                                  // new site live: reload
  | { k: 'uptodate'; at: string }
  | { k: 'error'; msg: string; url?: string };

const fmt = (iso: string) => new Date(iso).toLocaleString('en', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
const POLL_MS = 15000;

/** Shown at the top of every page when a newer version of the data is already live. */
export function NewDataBanner() {
  const { db } = useStore();
  const [show, setShow] = useState(false);
  useEffect(() => {
    const t = setTimeout(async () => {
      const m = await repoMeta();
      if (!m || m.builtAt <= db.data.meta.builtAt) return;
      try {
        const d = await latestRun('deploy-pages.yml');
        if (d?.status === 'completed' && d.conclusion === 'success' && d.created_at > m.builtAt) setShow(true);
      } catch { /* rate limited: try next visit */ }
    }, 3000);
    return () => clearTimeout(t);
  }, [db]);
  if (!show) return null;
  return (
    <div className="sticky top-0 z-50 flex items-center justify-between gap-3 bg-gi px-4 py-2 text-sm font-semibold text-ink" role="status">
      <span>New game data is available.</span>
      <button onClick={hardReload} className="rounded-lg bg-ink px-3 py-1 text-cream">Reload</button>
    </div>
  );
}

export function UpdateButton() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button small kind="ghost" onClick={() => setOpen(true)}>Check for updates</Button>
      <Sheet open={open} onClose={() => setOpen(false)} title="Game data updates"><UpdatePanel /></Sheet>
    </>
  );
}

function UpdatePanel() {
  const { db } = useStore();
  const siteBuilt = db.data.meta.builtAt;
  const [phase, setPhase] = useState<Phase>({ k: 'idle' });
  const [last, setLast] = useState<Run | null>(null);
  const [token, setTok] = useState<string | null>(getToken());
  const [draft, setDraft] = useState('');
  const [showKey, setShowKey] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stop = () => { if (timer.current) clearTimeout(timer.current); timer.current = null; };
  useEffect(() => stop, []);

  // status on open: last refresh run, and whether a newer version is already live
  useEffect(() => {
    (async () => {
      try {
        setLast(await latestRun('refresh-data.yml'));
        const m = await repoMeta();
        if (m && m.builtAt > siteBuilt) {
          const d = await latestRun('deploy-pages.yml');
          if (d && d.created_at > m.builtAt && d.status === 'completed' && d.conclusion === 'success') setPhase({ k: 'ready' });
          else if (d && d.status !== 'completed') setPhase({ k: 'deploying', run: d, since: Date.parse(m.builtAt) });
        }
      } catch { /* limit reached: the buttons still work */ }
    })();
  }, [siteBuilt]);

  const follow = useCallback((since: number) => {
    const tick = async () => {
      try {
        const run = await latestRun('refresh-data.yml');
        const fresh = run && Date.parse(run.created_at) >= since - 60_000 ? run : null;
        if (!fresh) {
          if (Date.now() - since > 10 * 60_000) { setPhase({ k: 'error', msg: 'No update run started on GitHub. Open the GitHub page and press "Run workflow".', url: REFRESH_PAGE }); return; }
          setPhase({ k: 'waiting', since });
        } else if (fresh.status !== 'completed') {
          setPhase({ k: 'checking', run: fresh });
        } else if (fresh.conclusion !== 'success') {
          setPhase({ k: 'error', msg: 'The update stopped with an error. Open the run on GitHub to see why (or send me the message).', url: fresh.html_url }); return;
        } else {
          const m = await repoMeta();
          if (!m || m.builtAt <= siteBuilt) { setPhase({ k: 'uptodate', at: fresh.created_at }); setLast(fresh); return; }
          const d = await latestRun('deploy-pages.yml');
          const dep = d && Date.parse(d.created_at) >= Date.parse(fresh.created_at) ? d : null;
          if (dep?.status === 'completed') {
            if (dep.conclusion === 'success') { setPhase({ k: 'ready' }); return; }
            setPhase({ k: 'error', msg: 'New data was found, but publishing the site failed.', url: dep.html_url }); return;
          }
          setPhase({ k: 'deploying', run: dep, since });
        }
      } catch (e) {
        if (e instanceof RateLimited) { setPhase({ k: 'error', msg: 'GitHub limits how often this page can ask for status. The update keeps running; check again in a few minutes.' }); return; }
      }
      timer.current = setTimeout(tick, POLL_MS);
    };
    stop();
    timer.current = setTimeout(tick, 4000);
  }, [siteBuilt]);

  const start = async () => {
    const since = Date.now();
    if (token) {
      const err = await startWithToken(token);
      if (err) { setPhase({ k: 'error', msg: err }); return; }
      setPhase({ k: 'waiting', since });
    } else {
      window.open(REFRESH_PAGE, '_blank', 'noopener');
      setPhase({ k: 'waiting', since });
    }
    follow(since);
  };

  const busy = phase.k === 'waiting' || phase.k === 'checking' || phase.k === 'deploying';
  return (
    <div className="grid gap-4">
      <div className="rounded-xl bg-panel p-3 text-sm">
        <div><span className="text-mute">This page's data: </span>{fmt(db.data.meta.fetchedAt)}</div>
        {last && <div><span className="text-mute">Last check on GitHub: </span>{fmt(last.created_at)}, {last.status !== 'completed' ? 'running' : last.conclusion === 'success' ? 'OK' : 'failed'}</div>}
        <div className="mt-1 text-xs text-mute">Automatic checks run every 3 hours; a full refresh runs Monday and Thursday.</div>
      </div>

      <Status phase={phase} hasToken={!!token} />

      {phase.k === 'ready'
        ? <Button full onClick={hardReload}>Reload with the new data</Button>
        : <Button full onClick={start} disabled={busy}>{busy ? 'Updating…' : token ? 'Update now' : 'Update now (opens GitHub)'}</Button>}

      <div className="rounded-xl border border-line p-3 text-sm">
        <button className="w-full text-left font-semibold" onClick={() => setShowKey(!showKey)} aria-expanded={showKey}>
          One-tap updates on this device {token ? '(on)' : '(optional)'} {showKey ? '▴' : '▾'}
        </button>
        {showKey && (
          <div className="mt-2 grid gap-2 text-mute">
            {token ? (
              <>
                <p>A key is saved in this browser only. "Update now" starts the refresh directly.</p>
                <Button small kind="quiet" onClick={() => { setToken(null); setTok(null); }}>Remove key from this device</Button>
              </>
            ) : (
              <>
                <p>Without a key, "Update now" opens GitHub where you press <b className="text-cream">Run workflow</b>. To skip that, create a limited key once:</p>
                <ol className="list-decimal pl-5">
                  <li>GitHub → Settings → Developer settings → Personal access tokens → <b className="text-cream">Fine-grained tokens</b> → Generate.</li>
                  <li>Repository access: <b className="text-cream">Only select repositories</b> → dbl-team-forge.</li>
                  <li>Permissions → Repository → <b className="text-cream">Actions: Read and write</b>. Nothing else.</li>
                  <li>Paste it below. It stays in this browser only, never in the site or the repo. Don't share it anywhere else, including chats.</li>
                </ol>
                <input type="password" value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="github_pat_…" autoComplete="off"
                  className="rounded-lg border border-line bg-panel px-3 py-2 text-cream" aria-label="GitHub key" />
                <Button small onClick={() => { if (draft.trim()) { setToken(draft); setTok(draft.trim()); setDraft(''); } }} disabled={!draft.trim()}>Save on this device</Button>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function Status({ phase, hasToken }: { phase: Phase; hasToken: boolean }) {
  const box = (tone: string, children: React.ReactNode) => <div className={`rounded-xl p-3 text-sm ${tone}`} role="status">{children}</div>;
  switch (phase.k) {
    case 'idle': return null;
    case 'waiting': return box('bg-panel', hasToken
      ? 'Starting the update on GitHub…'
      : <>On the GitHub page, press <b>Run workflow</b>, then the green <b>Run workflow</b>. Come back here: this page follows the progress.</>);
    case 'checking': return box('bg-panel', <>Downloading the latest characters, equipment and PvP tiers… (about 5 minutes) <a className="text-gi underline" href={phase.run.html_url} target="_blank" rel="noreferrer">view on GitHub</a></>);
    case 'deploying': return box('bg-panel', 'New game data found. Publishing the new version of the site… (about 1 minute)');
    case 'ready': return box('bg-ok/20 text-cream', 'The new version is live.');
    case 'uptodate': return box('bg-panel', `Checked at ${fmt(phase.at)}: no new data on dblegends.net yet. If an event just started, the community database may need a few hours to add it.`);
    case 'error': return box('bg-bad/20 text-cream', <>{phase.msg} {phase.url && <a className="underline" href={phase.url} target="_blank" rel="noreferrer">Open on GitHub</a>}</>);
  }
}
