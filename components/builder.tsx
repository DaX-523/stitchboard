'use client';

import {
  Background, BackgroundVariant, Controls, ReactFlow, ReactFlowProvider, useReactFlow,
  type Connection, type Edge, type EdgeChangeset, type NodeChangeset,
} from '@xyflow/react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { exportCode } from '@/lib/export';
import { flowSchema, planLevels, type Flow, type FlowNode, type NodeKind } from '@/lib/flow';
import { MODELS } from '@/lib/models-list';
import { TEMPLATES } from '@/lib/templates';
import { Block, KIND, Motif, type BlockType } from './block';
import { Inspector } from './inspector';
import { RunPanel, TestPanel, type Case } from './panels';
import { post, useRun } from './use-run';

const nodeTypes = { block: Block };
const SAVE = 'stitchboard-draft-v1';
type Saved = { flow: Flow; input: string; cases: Case[] };

const CASES: Record<string, Case[]> = {
  support: [
    { input: 'I was charged twice this month', expect: 'charged twice' },
    { input: 'The app shows a blank screen', expect: 'blank screen' },
  ],
  quote: [{ input: '3 * 500', expect: '1500' }, { input: '14 * 850 + 1200', expect: '13100' }],
  panel: [{ input: 'A tiffin subscription app', expect: 'Engineer' }],
};
const first: Saved = { flow: TEMPLATES[0].flow, input: TEMPLATES[0].sample, cases: CASES.support };

function fresh(kind: NodeKind, id: string, x: number, y: number): FlowNode {
  const base = { id, name: KIND[kind].label, x, y };
  switch (kind) {
    case 'agent': return { ...base, kind, model: 'demo', instructions: 'Reply in two short sentences.', prompt: '{{input}}', tools: [] };
    case 'check': return { ...base, kind, op: 'contains', value: 'yes' };
    case 'approval': return { ...base, kind, question: 'Go ahead?' };
    case 'text': return { ...base, kind, template: '{{input}}' };
    default: return { ...base, kind };
  }
}

function Editor() {
  const [saved, setSaved] = useState<Saved>(first);
  const [picked, setPicked] = useState<string | null>(null);
  const [sizes, setSizes] = useState<Record<string, { width: number; height: number }>>({});
  const [pickedEdge, setPickedEdge] = useState<string | null>(null);
  const [tab, setTab] = useState<'run' | 'block' | 'tests'>('run');
  const [apiKey, setApiKey] = useState('');
  const [idea, setIdea] = useState('');
  const [ideaModel, setIdeaModel] = useState('demo');
  const [drafting, setDrafting] = useState(false);
  const [note, setNote] = useState('');
  const [dialog, setDialog] = useState<'code' | 'publish' | 'key' | null>(null);
  const [live, setLive] = useState<{ id: string; key: string } | null>(null);
  const [problem, setProblem] = useState('');
  const [copied, setCopied] = useState(false);
  const box = useRef<HTMLDialogElement>(null);
  const loaded = useRef(false);
  const { run, go, reset } = useRun();
  const view = useReactFlow();
  const { flow, input, cases } = saved;

  const setFlow = useCallback((fn: (f: Flow) => Flow) => setSaved(s => ({ ...s, flow: fn(s.flow) })), []);
  const fit = useCallback(() => setTimeout(() => view.fitView({ padding: '28px', duration: 300 }), 80), [view]);

  // The draft lives in this browser. Storage can be blocked, so failures are ignored.
  useEffect(() => {
    try {
      const raw = JSON.parse(localStorage.getItem(SAVE) ?? 'null');
      if (raw) setSaved({ flow: flowSchema.parse(raw.flow), input: String(raw.input ?? ''), cases: raw.cases ?? [] });
    } catch {}
    loaded.current = true;
    fit();
  }, [fit]);
  useEffect(() => {
    if (!loaded.current) return;
    try { localStorage.setItem(SAVE, JSON.stringify(saved)); } catch {}
  }, [saved]);
  useEffect(() => {
    if (dialog) box.current?.showModal();
    else box.current?.close();
    setCopied(false);
  }, [dialog]);

  const nodes = useMemo<BlockType[]>(
    () => flow.nodes.map(n => ({ id: n.id, type: 'block', position: { x: n.x, y: n.y }, measured: sizes[n.id], selected: n.id === picked, deletable: n.kind !== 'start', data: { node: n, state: run.trace[n.id]?.state ?? 'idle', ms: run.trace[n.id]?.ms } })),
    [flow.nodes, picked, run.trace, sizes],
  );
  const edges = useMemo<Edge[]>(
    () => flow.edges.map(e => {
      const from = run.trace[e.from];
      const used = from?.state === 'done' && (!e.branch || e.branch === from.result?.branch);
      const next = run.trace[e.to]?.state;
      return { id: e.id, source: e.from, target: e.to, sourceHandle: e.branch, selected: e.id === pickedEdge, className: used && next === 'running' ? 'sewing' : used && next ? 'used' : '' };
    }),
    [flow.edges, run.trace, pickedEdge],
  );

  const remove = useCallback((id: string) => {
    setFlow(f => ({ ...f, nodes: f.nodes.filter(n => n.id !== id || n.kind === 'start'), edges: f.edges.filter(e => e.from !== id && e.to !== id) }));
    setPicked(null);
    setTab('run');
  }, [setFlow]);

  const onNodesChange = useCallback((changes: NodeChangeset<BlockType>) => {
    for (const c of changes.getByType('remove')) remove(c.id);
    const measured = changes.getByType('dimensions').filter(c => c.dimensions);
    if (measured.length) setSizes(s => ({ ...s, ...Object.fromEntries(measured.map(c => [c.id, c.dimensions!])) }));
    const moved = new Map(changes.getByType('position').filter(c => c.position).map(c => [c.id, c.position!]));
    if (moved.size) setFlow(f => ({ ...f, nodes: f.nodes.map(n => (moved.has(n.id) ? { ...n, ...moved.get(n.id)! } : n)) }));
  }, [remove, setFlow]);

  const onEdgesChange = useCallback((changes: EdgeChangeset<Edge>) => {
    for (const c of changes) {
      if (c.type === 'remove') setFlow(f => ({ ...f, edges: f.edges.filter(e => e.id !== c.id) }));
      if (c.type === 'select') setPickedEdge(c.selected ? c.id : null);
    }
  }, [setFlow]);

  const onConnect = useCallback((c: Connection) => {
    if (c.source === c.target) return;
    const branch = c.sourceHandle === 'yes' || c.sourceHandle === 'no' ? c.sourceHandle : undefined;
    const id = `${c.source}-${branch ?? 'out'}-${c.target}`;
    setFlow(f => (f.edges.some(e => e.id === id || (e.from === c.source && e.to === c.target && e.branch === branch)) ? f : { ...f, edges: [...f.edges, { id, from: c.source, to: c.target, ...(branch ? { branch } : {}) }] }));
  }, [setFlow]);

  const add = (kind: NodeKind) => {
    const n = Array.from({ length: 40 }, (_, i) => i + 1).find(i => !flow.nodes.some(x => x.id === `${kind}_${i}`));
    const id = `${kind}_${n}`;
    // New blocks go below the drawing, so they never cover another block.
    const y = Math.max(...flow.nodes.map(b => b.y)) + 170;
    const x = flow.nodes.reduce((sum, b) => sum + b.x, 0) / flow.nodes.length;
    setFlow(f => ({ ...f, nodes: [...f.nodes, fresh(kind, id, Math.round(x), y)] }));
    fit();
    setPicked(id);
    setTab('block');
  };

  const open = (f: Flow, sample: string, tests: Case[]) => {
    reset();
    setPicked(null);
    setTab('run');
    setSaved({ flow: structuredClone(f), input: sample, cases: tests });
    fit();
  };

  const start = () => {
    setTab('run');
    void go(flow, input, apiKey);
  };

  const draft = async () => {
    setDrafting(true);
    setNote('');
    try {
      const r = await post<{ flow: Flow; note?: string }>('/api/draft', { description: idea, model: ideaModel }, apiKey);
      open(r.flow, '', []);
      setNote(r.note ?? '');
    } catch (e) {
      setNote((e as Error).message);
    }
    setDrafting(false);
  };

  const publish = async () => {
    setLive(null);
    setProblem('');
    setDialog('publish');
    try {
      setLive(await post('/api/publish', { flow }));
    } catch (e) {
      setProblem((e as Error).message);
    }
  };

  const code = useMemo(() => {
    if (dialog !== 'code') return '';
    try { return exportCode(flow); } catch (e) { return `// ${(e as Error).message}`; }
  }, [dialog, flow]);
  const broken = useMemo(() => { try { planLevels(flowSchema.parse(flow)); return ''; } catch (e) { return e instanceof Error && !('issues' in e) ? e.message : 'A block is missing its name or text.'; } }, [flow]);
  const node = flow.nodes.find(n => n.id === picked);
  const copy = (text: string) => navigator.clipboard.writeText(text).then(() => setCopied(true), () => setCopied(false));
  const curl = live && `curl -X POST ${location.origin}/api/v1/flows/${live.id}/run \\\n  -H "Authorization: Bearer ${live.key}" \\\n  -H "Content-Type: application/json" \\\n  -d '{"input": "Hello"}'`;

  return (
    <div className="app">
      <header className="bar">
        <h1>Stitchboard</h1>
        <input aria-label="Flow name" value={flow.name} maxLength={80} onChange={e => setFlow(f => ({ ...f, name: e.target.value }))} />
        <span className="space" />
        <button onClick={() => setDialog('key')}>{apiKey ? 'Change model key' : 'Add model key'}</button>
        <button disabled={!!broken} onClick={() => setDialog('code')}>Get code</button>
        <button disabled={!!broken} onClick={publish}>Publish</button>
        <button className="go" disabled={run.busy || !!broken || !input.trim()} onClick={start}>{run.busy ? 'Running' : 'Run'}</button>
      </header>

      <aside className="side left">
        <section className="group">
          <h2>Describe a job</h2>
          <textarea aria-label="What should the agents do?" placeholder="Read a job post, write a cover note, and ask me before sending" value={idea} maxLength={2000} onChange={e => setIdea(e.target.value)} />
          <label className="field">
            <span>Drafted by</span>
            <select value={ideaModel} onChange={e => setIdeaModel(e.target.value)}>{MODELS.map(m => <option key={m.id} value={m.id}>{m.label}</option>)}</select>
          </label>
          <button className="btn" disabled={drafting || idea.trim().length < 8} onClick={draft}>{drafting ? 'Drafting' : 'Draft the flow'}</button>
          {note && <p className="hint" role="status">{note}</p>}
        </section>
        <section className="group">
          <h2>Add a block</h2>
          {(['agent', 'check', 'approval', 'text', 'end'] as NodeKind[]).map(k => (
            <button key={k} className="pick" data-kind={k} onClick={() => add(k)}>
              <span className="stamp"><Motif kind={k} /></span>
              <b>{KIND[k].label}</b>
              <small>{KIND[k].about}</small>
            </button>
          ))}
        </section>
        <section className="group">
          <h2>Start from an example</h2>
          {TEMPLATES.map(t => (
            <button key={t.key} className="pick" style={{ gridTemplateColumns: '1fr' }} onClick={() => { setNote(''); open(t.flow, t.sample, CASES[t.key]); }}>
              <b>{t.flow.name}</b>
              <small style={{ gridColumn: 1 }}>{t.about}</small>
            </button>
          ))}
        </section>
      </aside>

      <main className="canvas">
        <ReactFlow
          nodes={nodes} edges={edges} nodeTypes={nodeTypes}
          onNodesChange={onNodesChange} onEdgesChange={onEdgesChange} onConnect={onConnect}
          onNodeClick={(_e, n) => { setPicked(n.id); setTab('block'); }}
          onPaneClick={() => setPicked(null)}
          deleteKeyCode={['Backspace', 'Delete']} minZoom={0.2} fitView fitViewOptions={{ padding: '28px' }} proOptions={{ hideAttribution: false }}
        >
          <Background variant={BackgroundVariant.Dots} gap={22} size={1.6} color="#c3cbe4" />
          <Controls showInteractive={false} />
        </ReactFlow>
      </main>

      <aside className="side right">
        <div className="tabs" role="tablist">
          {(['run', 'block', 'tests'] as const).map(t => (
            <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)}>{{ run: 'Run', block: 'Block', tests: 'Tests' }[t]}</button>
          ))}
        </div>
        {broken && <p className="error" style={{ padding: '14px 16px 0' }}>{broken}</p>}
        {tab === 'run' && (
          <RunPanel flow={flow} run={run} input={input} setInput={v => setSaved(s => ({ ...s, input: v }))} onRun={start}
            onAnswer={approved => void go(flow, input, apiKey, { runId: run.outcome!.runId, node: run.outcome!.waitingFor!, approved })} />
        )}
        {tab === 'block' && (node
          ? <Inspector key={node.id} node={node} sources={flow.edges.filter(e => e.to === node.id).map(e => e.from)} onChange={n => setFlow(f => ({ ...f, nodes: f.nodes.map(x => (x.id === n.id ? n : x)) }))} onDelete={() => remove(node.id)} />
          : <p className="pane hint">Click a block on the canvas to change it.</p>)}
        {tab === 'tests' && <TestPanel flow={flow} apiKey={apiKey} cases={cases} setCases={c => setSaved(s => ({ ...s, cases: c }))} />}
      </aside>

      <dialog ref={box} onClose={() => setDialog(null)} aria-labelledby="dialog-title">
        {dialog === 'key' && (
          <form className="stack" method="dialog">
            <h2 id="dialog-title">Model key</h2>
            <p>Paste a key for the model your agents use. It stays in this tab and is sent only with your runs. Reloading the page clears it.</p>
            <label className="field"><span>API key</span><input type="password" autoComplete="off" value={apiKey} onChange={e => setApiKey(e.target.value.trim())} /></label>
            <div className="row"><button className="btn main">Use this key</button><button className="btn" type="button" onClick={() => setApiKey('')}>Clear</button></div>
          </form>
        )}
        {dialog === 'code' && (
          <div className="stack">
            <h2 id="dialog-title">Mastra code for {flow.name}</h2>
            <p>This file runs in any Mastra project. Agents on the demo model are switched to Gemini Flash.</p>
            <pre tabIndex={0}>{code}</pre>
            <div className="row"><button className="btn main" onClick={() => copy(code)}>{copied ? 'Copied' : 'Copy code'}</button><button className="btn" onClick={() => setDialog(null)}>Close</button></div>
          </div>
        )}
        {dialog === 'publish' && (
          <div className="stack">
            <h2 id="dialog-title">{live ? 'Published' : problem ? 'Not published' : 'Publishing'}</h2>
            {problem && <p className="error">{problem}</p>}
            {live && (
              <>
                <p>Copy the key now. It is shown once, and only its hash is saved. Later edits here do not change the published copy.</p>
                <pre tabIndex={0}>{curl}</pre>
                <p className="hint">Agents on a real model also need your model key in an <code>x-model-key</code> header.</p>
              </>
            )}
            <div className="row">{live && <button className="btn main" onClick={() => copy(curl!)}>{copied ? 'Copied' : 'Copy request'}</button>}<button className="btn" onClick={() => setDialog(null)}>Close</button></div>
          </div>
        )}
      </dialog>
    </div>
  );
}

export const Builder = () => (
  <ReactFlowProvider>
    <Editor />
  </ReactFlowProvider>
);
