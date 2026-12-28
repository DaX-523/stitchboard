'use client';

import { useEffect, useRef, useState } from 'react';
import type { EvalRow } from '@/lib/engine';
import type { Flow } from '@/lib/flow';
import { took } from './block';
import { post, type RunState } from './use-run';

/** Names the place where a run ended early, because no wire led on from there. */
function deadEnd(flow: Flow, run: RunState) {
  for (const n of flow.nodes) {
    const t = run.trace[n.id];
    if (n.kind === 'end' || t?.state !== 'done' || flow.edges.some(e => e.from === n.id && (!e.branch || e.branch === t.result?.branch))) continue;
    return `The flow stopped at "${n.name}", because nothing is joined ${t.result?.branch ? `to its ${t.result.branch === 'yes' ? 'Yes' : 'No'} side` : 'after it'}.`;
  }
  return 'The flow finished without reaching End.';
}

export function RunPanel(p: { flow: Flow; run: RunState; needsKey: boolean; demoOnly: boolean; demoSite: boolean; onAddKey: () => void; input: string; setInput: (s: string) => void; onRun: () => void; onAnswer: (approved: boolean) => void }) {
  const { run, flow } = p;
  const first = flow.nodes.find(n => n.kind === 'start')?.name;
  const name = (id: string) => flow.nodes.find(n => n.id === id)?.name ?? id;
  const demo = (id: string) => flow.nodes.some(n => n.id === id && n.kind === 'agent' && n.model === 'demo');
  const waiting = run.outcome?.status === 'waiting' ? run.trace[run.outcome.waitingFor!] : undefined;
  // On a phone the question or the result can appear below the fold. Bring it into view, and move nothing if it can already be seen.
  const answer = useRef<HTMLDivElement>(null);
  useEffect(() => { if (run.outcome) answer.current?.scrollIntoView({ block: 'nearest' }); }, [run.outcome]);
  return (
    <div className="pane">
      <label className="field">
        <span>{first && first !== 'Start' ? first : 'First message'}</span>
        <textarea rows={4} value={p.input} maxLength={8000} onChange={e => p.setInput(e.target.value)} />
      </label>
      {p.needsKey && <p className="hint">This flow uses a real AI model, so it needs a key of yours. To look around without one, open an example under "Try without a key".</p>}
      <button className="btn main" disabled={run.busy || (!p.needsKey && !p.input.trim())} onClick={p.onRun}>{run.busy ? 'Running' : p.needsKey ? 'Add a key to run' : 'Run'}</button>
      {p.demoSite && <p className="hint">This free demo gives you 2 runs a day. A set of tests or a drafted flow counts as one.</p>}
      {!p.input.trim() && <p className="hint">Write a message above to run the flow.</p>}
      {p.demoOnly && <p className="hint">The agents use the demo model. It is not AI. It gives prepared answers, and when it has to pick a word from a list, it looks for that word in the message. <button className="btn plain" onClick={p.onAddKey}>Add model key</button> for real answers.</p>}
      <div aria-live="polite" className="group" ref={answer}>
        {waiting && (
          <div className="ask">
            <strong>{waiting.question}</strong>
            <q>{waiting.text}</q>
            <div className="row">
              <button className="btn main" onClick={() => p.onAnswer(true)}>Yes, approve</button>
              <button className="btn bad" onClick={() => p.onAnswer(false)}>No, refuse</button>
            </div>
            {p.demoSite && <small className="hint">You can answer within 24 hours, even after closing this page. Then the run is deleted.</small>}
          </div>
        )}
        {run.outcome?.status === 'done' && (run.outcome.output ? <><h2>Result</h2><div className="result">{run.outcome.output}</div></> : <p className="note">{deadEnd(flow, run)}</p>)}
        {run.outcome?.status === 'failed' && <p className="error">{run.outcome.error}</p>}
      </div>
      {run.order.length > 0 && (
        <ol className="trace" aria-label="What each block did">
          {run.order.filter(id => run.trace[id].state !== 'skipped').map(id => {
            const t = run.trace[id];
            return (
              <li key={id}>
                <div className="top">
                  <strong>{name(id)}</strong>
                  <span className="hint">
                    {t.ms !== undefined ? took(t.ms) : t.state === 'waiting' ? 'waiting' : t.state === 'failed' ? 'failed' : 'running'}
                    {t.tokens && !demo(id) ? `, ${t.tokens} tokens` : ''}
                  </span>
                </div>
                {t.toolCalls?.length ? <span className="hint">Used {t.toolCalls.join(', ')}</span> : null}
                {t.error ? <span className="error">{t.error}</span> : <span className="out">{t.result?.branch ? (t.result.branch === 'yes' ? 'Went to Yes' : 'Went to No') : t.result?.text}</span>}
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}

export type Case = { input: string; expect: string; refuse?: boolean };

const short = (s: string) => (s.length > 400 ? `${s.slice(0, 400).trimEnd()}…` : s);

export function TestPanel({ flow, apiKey, needsKey, demoOnly, demoSite, onAddKey, cases, setCases }: { flow: Flow; apiKey: string; needsKey: boolean; demoOnly: boolean; demoSite: boolean; onAddKey: () => void; cases: Case[]; setCases: (c: Case[]) => void }) {
  const [rows, setRows] = useState<EvalRow[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const asks = flow.nodes.some(n => n.kind === 'approval');
  const ready = cases.filter(c => c.input.trim() && c.expect.trim());
  const edit = (i: number, patch: Partial<Case>) => {
    setCases(cases.map((c, k) => (k === i ? { ...c, ...patch } : c)));
    setRows([]);
  };
  const go = async () => {
    setBusy(true);
    setError('');
    try {
      setRows((await post<{ rows: EvalRow[] }>('/api/evals', { flow, cases: ready }, apiKey)).rows);
    } catch (e) {
      setRows([]);
      setError((e as Error).message);
    }
    setBusy(false);
  };
  return (
    <div className="pane">
      <p className="hint">Write a message, and a word its answer must contain. Pick a word that a wrong answer would not have.</p>
      {demoOnly && <p className="hint">With the demo model, a test shows which way a message goes. It cannot show if the answers are good, because they are prepared. <button className="btn plain" onClick={onAddKey}>Add model key</button> to test real answers.</p>}
      {rows.length > 0 && <h2 aria-live="polite">{rows.filter(r => r.pass).length} of {rows.length} passed</h2>}
      {error && <p className="error">{error}</p>}
      <div>
        {cases.map((c, i) => {
          const row = rows.find(r => r.input === c.input && r.expect === c.expect && !!r.refuse === !!c.refuse);
          return (
            <div className="case" key={i}>
              <textarea aria-label={`Test ${i + 1} message`} placeholder="Message" rows={2} value={c.input} onChange={e => edit(i, { input: e.target.value })} />
              <input aria-label={`Test ${i + 1} expected text`} placeholder="Answer must contain" value={c.expect} onChange={e => edit(i, { expect: e.target.value })} />
              {asks && (
                <select aria-label={`Test ${i + 1} answer to approvals`} value={c.refuse ? 'no' : 'yes'} onChange={e => edit(i, { refuse: e.target.value === 'no' || undefined })}>
                  <option value="yes">Approvals are answered Yes</option>
                  <option value="no">Approvals are answered No</option>
                </select>
              )}
              {row && <p className="hint got"><span className={row.pass ? 'pass' : 'fail'}>{row.pass ? 'Passed' : 'Failed'}</span> {row.output ? `The answer was: ${short(row.output)}` : 'The answer was empty.'}</p>}
              <div className="row">
                <button className="btn plain" onClick={() => { setCases(cases.filter((_, k) => k !== i)); setRows([]); }}>Remove</button>
              </div>
            </div>
          );
        })}
      </div>
      <div className="row">
        <button className="btn" disabled={cases.length >= (demoSite ? 10 : 20)} onClick={() => setCases([...cases, { input: '', expect: '' }])}>Add test</button>
        <button className="btn main" disabled={busy || (!needsKey && !ready.length)} onClick={needsKey ? onAddKey : go}>{busy ? 'Testing' : needsKey ? 'Add a key to test' : 'Run tests'}</button>
      </div>
    </div>
  );
}
