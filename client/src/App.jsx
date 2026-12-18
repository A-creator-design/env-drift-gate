import { useEffect, useState } from 'react';
import { api, templateUrl } from './api/client.js';
import './App.css';

const ENVS = ['dev', 'staging', 'production'];

function DiffItem({ item, label, targetEnv, onAck }) {
  return (
    <li className="item">
      <div>
        <code>{item.key}</code> <span className={`tag ${label}`}>{label}</span>
        {item.isSecret && <span className="tag secret">secret</span>}
        {item.base !== undefined && !item.isSecret && (
          <small> {item.baseEmpty ? '(empty)' : item.base} → {item.targetEmpty ? '(empty)' : item.target}</small>
        )}
      </div>
      {item.acknowledged ? (
        <small className="ok">Acknowledged: {item.ackReason}</small>
      ) : (
        <button className="small" onClick={() => onAck(item.key, targetEnv)}>Acknowledge</button>
      )}
    </li>
  );
}

export default function App() {
  const [projects, setProjects] = useState([]);
  const [selected, setSelected] = useState(null);
  const [snaps, setSnaps] = useState([]);
  const [gate, setGate] = useState(null);
  const [diff, setDiff] = useState(null);
  const [error, setError] = useState('');
  const [newName, setNewName] = useState('');
  const [env, setEnv] = useState('dev');
  const [rawText, setRawText] = useState('');
  const [baseRef, setBaseRef] = useState('dev@latest');
  const [targetRef, setTargetRef] = useState('production@latest');
  const [reason, setReason] = useState('Intentional difference');

  const run = async (fn) => {
    setError('');
    try { return await fn(); } catch (e) { setError(e.message); }
  };

  const loadProjects = () => run(async () => setProjects((await api('/projects')).data));
  const loadSnaps = (id) => run(async () => setSnaps((await api(`/projects/${id}/snapshots`)).data));
  useEffect(() => { loadProjects(); }, []);

  const select = (p) => {
    setSelected(p); setGate(null); setDiff(null); setSnaps([]);
    loadSnaps(p._id);
  };

  const createProject = (e) => {
    e.preventDefault();
    run(async () => {
      const { data } = await api('/projects', { method: 'POST', body: { name: newName } });
      setNewName('');
      await loadProjects();
      select(data);
    });
  };

  const removeProject = (p) => {
    if (!window.confirm(`Delete ${p.name} and all its snapshots?`)) return;
    run(async () => {
      await api(`/projects/${p._id}`, { method: 'DELETE' });
      if (selected?._id === p._id) { setSelected(null); setSnaps([]); setGate(null); setDiff(null); }
      await loadProjects();
    });
  };

  const runGate = () => run(async () => {
    setGate((await api(`/projects/${selected._id}/gate/production`, { allow: [422] })).data);
  });

  const submitSnapshot = (e) => {
    e.preventDefault();
    const text = rawText;
    setRawText(''); // clear raw .env from React state immediately
    run(async () => {
      await api(`/projects/${selected._id}/snapshots`, { method: 'POST', body: { environment: env, rawText: text } });
      await loadSnaps(selected._id);
    });
  };

  const compare = () => run(async () => {
    const q = new URLSearchParams({ base: baseRef, target: targetRef });
    setDiff((await api(`/projects/${selected._id}/diff?${q}`)).data);
  });

  const acknowledge = (key, environment) => run(async () => {
    await api(`/projects/${selected._id}/ack`, { method: 'POST', body: { environment, key, reason } });
    await compare();
  });

  const rollback = (environment, version) => run(async () => {
    await api(`/projects/${selected._id}/snapshots/${environment}/rollback/${version}`, { method: 'POST' });
    await loadSnaps(selected._id);
  });

  return (
    <div className="layout">
      <aside className="sidebar">
        <h1>env-drift-gate</h1>
        <form onSubmit={createProject} className="row">
          <input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="New project name" />
          <button disabled={!newName.trim()}>Add</button>
        </form>
        <ul className="plist">
          {projects.map((p) => (
            <li key={p._id} className={selected?._id === p._id ? 'active' : ''}>
              <button className="link" onClick={() => select(p)}>{p.name}</button>
              <button className="small danger" onClick={() => removeProject(p)} aria-label={`Delete ${p.name}`}>✕</button>
            </li>
          ))}
          {!projects.length && <li className="muted">No projects yet.</li>}
        </ul>
      </aside>

      <main className="main">
        {error && <div className="banner error" role="alert">{error}</div>}
        {!selected ? (
          <p className="muted">Select or create a project to begin.</p>
        ) : (
          <>
            <header className="card">
              <h2>{selected.name}</h2>
              <div className="row">
                <button onClick={runGate}>Run production gate</button>
                <a className="btn" href={templateUrl(selected._id, 'dev')}>Download .env.example</a>
              </div>
              {gate && (
                <div className={`banner ${gate.status === 'PASS' ? 'pass' : 'blocked'}`}>
                  <strong>{gate.status === 'PASS' ? '200 PASS' : '422 BLOCKED'}</strong>
                  <ul>{gate.issues.map((i, n) => <li key={n}><code>{i.code}</code> {i.message}</li>)}</ul>
                </div>
              )}
            </header>

            <section className="card">
              <h3>Append snapshot</h3>
              <form onSubmit={submitSnapshot}>
                <div className="row">
                  <select value={env} onChange={(e) => setEnv(e.target.value)}>
                    {ENVS.map((x) => <option key={x}>{x}</option>)}
                  </select>
                  <button disabled={!rawText.trim()}>Save new version</button>
                </div>
                <textarea rows={6} value={rawText} onChange={(e) => setRawText(e.target.value)}
                  placeholder={'PORT=3000\nJWT_SECRET=...\nREDIS_URL='} spellCheck={false} autoComplete="off" />
              </form>
            </section>

            <section className="card">
              <h3>Compare environments</h3>
              <div className="row">
                <input value={baseRef} onChange={(e) => setBaseRef(e.target.value)} aria-label="Base reference" />
                <span>→</span>
                <input value={targetRef} onChange={(e) => setTargetRef(e.target.value)} aria-label="Target reference" />
                <button onClick={compare}>Compare</button>
              </div>
              <label className="muted">Acknowledge reason <input value={reason} onChange={(e) => setReason(e.target.value)} /></label>
              {diff && (
                <div>
                  <p className="muted">{diff.base.environment}@v{diff.base.version} → {diff.target.environment}@v{diff.target.version}</p>
                  {diff.potentialRenames.length > 0 && (
                    <div className="banner warn"><strong>Suspected typos / renames</strong>
                      <ul>{diff.potentialRenames.map((r, n) => (
                        <li key={n}><code>{r.from}</code> ↔ <code>{r.to}</code> — {r.reason} ({Math.round(r.confidence * 100)}%)</li>
                      ))}</ul>
                    </div>
                  )}
                  {diff.reusedSecrets.length > 0 && (
                    <div className="banner warn"><strong>Reused secrets across environments:</strong> {diff.reusedSecrets.join(', ')}</div>
                  )}
                  <ul className="items">
                    {diff.changes.map((c) => <DiffItem key={`c${c.key}`} item={c} label={c.type} targetEnv={diff.target.environment} onAck={acknowledge} />)}
                    {diff.missing.map((m) => <DiffItem key={`m${m.key}`} item={m} label="MISSING" targetEnv={diff.target.environment} onAck={acknowledge} />)}
                    {diff.extra.map((x) => <DiffItem key={`x${x.key}`} item={x} label="EXTRA" targetEnv={diff.target.environment} onAck={acknowledge} />)}
                  </ul>
                  {!diff.changes.length && !diff.missing.length && !diff.extra.length && <p className="ok">No drift detected.</p>}
                </div>
              )}
            </section>

            <section className="card">
              <h3>Snapshot history</h3>
              {!snaps.length && <p className="muted">No snapshots yet.</p>}
              <ul className="items">
                {snaps.map((s) => (
                  <li key={s.id} className="item">
                    <span><strong>{s.environment}</strong> v{s.version} · {s.entries.length} keys · <small>{new Date(s.createdAt).toLocaleString()}</small></span>
                    <button className="small" onClick={() => rollback(s.environment, s.version)}>Rollback to this</button>
                  </li>
                ))}
              </ul>
            </section>
          </>
        )}
      </main>
    </div>
  );
}
