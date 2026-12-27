'use client';

import {
  Background, BackgroundVariant, Controls, ReactFlow, ReactFlowProvider, useReactFlow,
  type Connection, type Edge, type EdgeChangeset, type NodeChangeset, type OnConnectEnd,
} from '@xyflow/react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { exportCode } from '@/lib/export';
import { WITH_FIRST, canWire, flowSchema, insertAfter, layout, makeEdge, planLevels, reopen, speakers, type Branch, type Flow, type FlowNode, type NodeKind } from '@/lib/flow';
import { MODELS } from '@/lib/models-list';
import { SAMPLES } from '@/lib/samples';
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

const EMPTY_FLOW: Flow = {
  name: 'My flow',
  nodes: [{ id: 'start', name: 'Start', kind: 'start', x: 0, y: 0 }, { id: 'end_1', name: 'End', kind: 'end', x: 560, y: 0 }],
  edges: [],
};

function fresh(kind: NodeKind, id: string): FlowNode {
  const base = { id, name: KIND[kind].label, x: 0, y: 0 };
  switch (kind) {
    case 'agent': return { ...base, kind, model: 'demo', instructions: 'Reply in two short sentences.', prompt: '{{input}}', tools: [] };
    case 'check': return { ...base, kind, op: 'contains', value: 'yes' };
    case 'approval': return { ...base, kind, question: 'Go ahead?' };
    case 'text': return { ...base, kind, template: '{{input}}' };
    default: return { ...base, kind };
  }
}

function Editor({ serverKeys }: { serverKeys: boolean }) {
  const [saved, setSaved] = useState<Saved>(first);
  const [picked, setPicked] = useState<string | null>(null);
  /** The bar over the canvas. A brief one goes away when the next block is added. */
  const [undo, setUndo] = useState<{ text: string; button: string; run: () => void; brief?: boolean } | null>(null);
  const [sizes, setSizes] = useState<Record<string, { width: number; height: number }>>({});
  const [pickedEdge, setPickedEdge] = useState<string | null>(null);
  const [tab, setTab] = useState<'add' | 'run' | 'block' | 'tests'>('run');
  const [apiKey, setApiKey] = useState('');
  const [everyModel, setEveryModel] = useState('');
  const [idea, setIdea] = useState('');
  const [ideaModel, setIdeaModel] = useState('demo');
  const [drafting, setDrafting] = useState(false);
  const [note, setNote] = useState('');
  const [dialog, setDialog] = useState<'code' | 'publish' | 'key' | null>(null);
  const [live, setLive] = useState<{ id: string; key: string } | null>(null);
  const [problem, setProblem] = useState('');
  const [publishing, setPublishing] = useState(false);
  const [copied, setCopied] = useState('');
  const [ready, setReady] = useState(false);
  const [kept, setKept] = useState(true);
  const box = useRef<HTMLDialogElement>(null);
  const { run, go, reset } = useRun();
  const view = useReactFlow();
  const { flow, input, cases } = saved;
  const latest = useRef(saved);
  useEffect(() => { latest.current = saved; }, [saved]);

  const setFlow = useCallback((fn: (f: Flow) => Flow) => setSaved(s => ({ ...s, flow: fn(s.flow) })), []);
  const fit = useCallback(() => setTimeout(() => view.fitView({ padding: '28px', duration: 300 }), 80), [view]);

  // The draft lives in this browser. It is read once, and nothing is written before that, or the example would replace it.
  useEffect(() => {
    try {
      const raw = JSON.parse(localStorage.getItem(SAVE) ?? 'null');
      if (raw) setSaved({ flow: reopen(raw.flow), input: String(raw.input ?? ''), cases: raw.cases ?? [] });
    } catch {}
    setReady(true);
  }, []);
  useEffect(() => { if (ready) fit(); }, [ready, fit]);
  useEffect(() => {
    if (!ready) return;
    try {
      localStorage.setItem(SAVE, JSON.stringify(saved));
      setKept(true);
    } catch { setKept(false); }
  }, [ready, saved]);
  useEffect(() => {
    if (dialog) box.current?.showModal();
    else box.current?.close();
    setCopied('');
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

  const panel = useRef<HTMLElement>(null);
  const pick = (id: string) => {
    setPicked(id);
    setTab('block');
  };
  // On a small screen the panel sits under the canvas. Bring it into view when its content changes.
  const show = (t: typeof tab) => {
    setTab(t);
    if (window.matchMedia('(max-width: 1000px)').matches) requestAnimationFrame(() => panel.current?.scrollIntoView({ block: 'start', behavior: 'smooth' }));
  };

  const remove = (id: string) => {
    const gone = flow.nodes.find(n => n.id === id);
    if (!gone || gone.kind === 'start') return;
    const wires = flow.edges.filter(e => e.from === id || e.to === id);
    setFlow(f => ({ ...f, nodes: f.nodes.filter(n => n.id !== id), edges: f.edges.filter(e => e.from !== id && e.to !== id) }));
    setUndo({
      text: `Deleted ${gone.name}.`, button: 'Undo', brief: true,
      run: () => {
        setUndo(null);
        setFlow(f => {
          if (f.nodes.some(n => n.id === id)) return f;
          const nodes = [...f.nodes, gone];
          const there = (x: string) => nodes.some(n => n.id === x);
          return { ...f, nodes, edges: [...f.edges, ...wires.filter(e => there(e.from) && there(e.to) && !f.edges.some(o => o.id === e.id))] };
        });
      },
    });
    setPicked(null);
    setTab('run');
  };
  const unwire = (id: string) => {
    setFlow(f => ({ ...f, edges: f.edges.filter(e => e.id !== id) }));
    setPickedEdge(null);
  };

  const onNodesChange = (changes: NodeChangeset<BlockType>) => {
    for (const c of changes.getByType('remove')) remove(c.id);
    const measured = changes.getByType('dimensions').filter(c => c.dimensions);
    if (measured.length) setSizes(s => ({ ...s, ...Object.fromEntries(measured.map(c => [c.id, c.dimensions!])) }));
    const moved = new Map(changes.getByType('position').filter(c => c.position).map(c => [c.id, c.position!]));
    if (moved.size) setFlow(f => ({ ...f, nodes: f.nodes.map(n => (moved.has(n.id) ? { ...n, ...moved.get(n.id)! } : n)) }));
  };

  const onEdgesChange = useCallback((changes: EdgeChangeset<Edge>) => {
    for (const c of changes) {
      if (c.type === 'remove') setFlow(f => ({ ...f, edges: f.edges.filter(e => e.id !== c.id) }));
      if (c.type === 'select') setPickedEdge(c.selected ? c.id : null);
    }
  }, [setFlow]);

  const wire = useCallback((from: string, to: string, branch: Branch) => {
    setFlow(f => (!canWire(f, from, to) || f.edges.some(e => e.from === from && e.to === to && e.branch === branch) ? f : { ...f, edges: [...f.edges, makeEdge(from, to, branch)] }));
  }, [setFlow]);
  const asBranch = (handle?: string | null): Branch => (handle === 'yes' || handle === 'no' ? handle : undefined);
  const onConnect = useCallback((c: Connection) => wire(c.source, c.target, asBranch(c.sourceHandle)), [wire]);
  // A wire dropped anywhere on a block counts, not only on its small square.
  const onConnectEnd: OnConnectEnd = (e, s) => {
    if (s.toHandle || s.fromHandle?.type !== 'source') return;
    const { clientX, clientY } = 'changedTouches' in e ? e.changedTouches[0] : e;
    const to = document.elementFromPoint(clientX, clientY)?.closest<HTMLElement>('.react-flow__node')?.dataset.id;
    if (to) wire(s.fromHandle.nodeId, to, asBranch(s.fromHandle.id));
  };

  const add = (kind: NodeKind) => {
    const n = Array.from({ length: 40 }, (_, i) => i + 1).find(i => !flow.nodes.some(x => x.id === `${kind}_${i}`));
    const block = fresh(kind, `${kind}_${n}`);
    if (block.kind === 'agent') {
      block.model = flow.nodes.findLast(x => x.kind === 'agent')?.model ?? (everyModel || block.model);
      if (picked && speakers(flow, picked).some(x => x.kind !== 'start')) block.prompt = WITH_FIRST;
    }
    setFlow(f => insertAfter(f, picked, block));
    setUndo(u => (u?.brief ? null : u));
    fit();
    setPicked(block.id);
    show('block');
  };

  const open = (f: Flow, sample: string, tests: Case[]) => {
    reset();
    setPicked(null);
    setTab('run');
    offer(f.name, saved);
    setSaved({ flow: structuredClone(f), input: sample, cases: tests });
    fit();
  };
  /** Offers the way back to the drawing that was just replaced, and from there forward again. */
  const offer = (name: string, before: Saved) => setUndo({
    text: `Opened ${name}.`, button: `Go back to ${before.flow.name || 'My flow'}`,
    run: () => {
      reset();
      setPicked(null);
      offer(before.flow.name, latest.current);
      setSaved(before);
      fit();
    },
  });
  const start = () => {
    setTab('run');
    void go(flow, input, apiKey);
  };

  const draft = async () => {
    setDrafting(true);
    setNote('');
    try {
      const r = await post<{ flow: Flow; sample: string; note?: string }>('/api/draft', { description: idea, model: ideaModel }, apiKey);
      open(r.flow, r.sample, []);
      setNote(r.note ?? '');
    } catch (e) {
      setNote((e as Error).message);
    }
    setDrafting(false);
  };

  const publish = async () => {
    setProblem('');
    setPublishing(true);
    try {
      setLive(await post('/api/publish', { flow }));
    } catch (e) {
      setProblem((e as Error).message);
    }
    setPublishing(false);
  };

  const code = useMemo(() => {
    if (dialog !== 'code') return '';
    try { return exportCode(flow); } catch (e) { return `// ${(e as Error).message}`; }
  }, [dialog, flow]);
  const broken = useMemo(() => { try { planLevels(flowSchema.parse(flow)); return ''; } catch (e) { return e instanceof Error && !('issues' in e) ? e.message : 'A block is missing its name or text.'; } }, [flow]);
  const node = flow.nodes.find(n => n.id === picked);
  const copy = (text: string) => navigator.clipboard.writeText(text).then(() => setCopied(text), () => setCopied(''));
  const untouched = flow.edges.length === 0 && flow.nodes.length === 2;
  const realModel = flow.nodes.some(n => n.kind === 'agent' && n.model !== 'demo');
  const needsKey = realModel && !apiKey && !serverKeys;
  const address = live && `${location.origin}/api/v1/flows/${live.id}/run`;
  const request = (data: string) => live && [`curl -X POST ${address}`, `-H "Authorization: Bearer ${live.key}"`, '-H "Content-Type: application/json"', ...(realModel && !serverKeys ? ['-H "x-model-key: YOUR_MODEL_KEY"'] : []), `-d '${data}'`].join(' \\\n  ');
  const curl = request('{"input": "Hello"}');
  const applyKey = () => {
    if (!everyModel) return;
    setFlow(f => ({ ...f, nodes: f.nodes.map(n => (n.kind === 'agent' ? { ...n, model: everyModel } : n)) }));
    setIdeaModel(everyModel);
  };

  return (
    <div className="app" data-tab={tab}>
      <header className="bar">
        <h1>Stitchboard</h1>
        <input aria-label="Flow name" value={flow.name} maxLength={80} onChange={e => setFlow(f => ({ ...f, name: e.target.value }))} />
        <span className="space">{ready && <small className="saved" role="status">{kept ? 'Saved in this browser' : 'Not saved: this browser blocks storage'}</small>}</span>
        <button onClick={() => { setNote(''); open(EMPTY_FLOW, '', []); setPicked('start'); show('add'); }}>New flow</button>
        <button onClick={() => setDialog('key')}>{apiKey ? 'Change model key' : 'Add model key'}</button>
        <button disabled={!!broken} onClick={() => setDialog('code')}>Get code</button>
        <button disabled={!!broken} onClick={() => { setLive(null); setProblem(''); setDialog('publish'); }}>Publish</button>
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
          <p className="hint">{node && node.kind !== 'end' ? `Goes after "${node.name}", the block you selected.` : 'Select a block first to add the next one after it.'}</p>
          {(['agent', 'check', 'approval', 'text', 'end'] as NodeKind[]).map(k => (
            <button key={k} className="pick" data-kind={k} onClick={() => add(k)}>
              <span className="stamp"><Motif kind={k} /></span>
              <b>{KIND[k].label}</b>
              <small>{KIND[k].about}</small>
            </button>
          ))}
        </section>
        <section className="group">
          <h2>Ready-made flows</h2>
          <p className="hint">{serverKeys ? 'Tested on Claude Haiku 5.5. Each comes with 10 tests.' : 'Tested on Claude Haiku 5.5. Each comes with 10 tests and needs an OpenRouter key.'}</p>
          {SAMPLES.map(s => (
            <button key={s.key} className="pick" style={{ gridTemplateColumns: '1fr' }} onClick={() => { setNote(''); open(s.flow, s.sample, s.cases); }}>
              <b>{s.flow.name}</b>
              <small style={{ gridColumn: 1 }}>{s.about}</small>
            </button>
          ))}
        </section>
        <section className="group">
          <h2>Try without a key</h2>
          {TEMPLATES.map(t => (
            <button key={t.key} className="pick" style={{ gridTemplateColumns: '1fr' }} onClick={() => { setNote(''); open(t.flow, t.sample, CASES[t.key]); }}>
              <b>{t.flow.name}</b>
              <small style={{ gridColumn: 1 }}>{t.about}</small>
            </button>
          ))}
        </section>
      </aside>

      <main className="canvas">
        {undo && <p className="toast" role="status">{undo.text} <button className="btn plain" onClick={undo.run}>{undo.button}</button><button className="btn plain" onClick={() => setUndo(null)}>Dismiss</button></p>}
        <ReactFlow
          nodes={nodes} edges={edges} nodeTypes={nodeTypes}
          onNodesChange={onNodesChange} onEdgesChange={onEdgesChange} onConnect={onConnect} onConnectEnd={onConnectEnd} elevateNodesOnSelect={false} elevateEdgesOnSelect={false}
          onNodeClick={(_e, n) => pick(n.id)}
          onPaneClick={() => setPicked(null)}
          deleteKeyCode={['Backspace', 'Delete']} minZoom={0.2} fitView fitViewOptions={{ padding: '28px' }} proOptions={{ hideAttribution: false }}
        >
          <Background variant={BackgroundVariant.Dots} gap={22} size={1.6} color="#c3cbe4" />
          <Controls showInteractive={false} />
        </ReactFlow>
        <div className="row tidy">
          {flow.edges.some(e => e.id === pickedEdge) && <button className="btn bad" onClick={() => unwire(pickedEdge!)}>Delete wire</button>}
          {!broken && <button className="btn" onClick={() => { setFlow(f => layout(structuredClone(f))); fit(); }}>Tidy up</button>}
        </div>
      </main>

      <aside className="side right" ref={panel}>
        <div className="tabs" role="tablist">
          {(['add', 'block', 'run', 'tests'] as const).map(t => (
            <button key={t} role="tab" className={t === 'add' ? 'small-only' : ''} aria-selected={tab === t} onClick={() => setTab(t)}>{{ add: 'Add', run: 'Run', block: 'Block', tests: 'Tests' }[t]}</button>
          ))}
        </div>
        {broken && (untouched
          ? <p className="next">Next, describe a job or add a block. A new block is joined to Start and End for you.</p>
          : <p className="error" style={{ padding: '14px 16px 0' }}>{broken}</p>)}
        {(tab === 'run' || tab === 'add') && (
          <RunPanel flow={flow} run={run} needsKey={needsKey} onAddKey={() => setDialog('key')} input={input} setInput={v => setSaved(s => ({ ...s, input: v }))} onRun={start}
            onAnswer={approved => void go(flow, input, apiKey, { runId: run.outcome!.runId, node: run.outcome!.waitingFor!, approved })} />
        )}
        {tab === 'block' && (node
          ? <Inspector key={node.id} node={node} flow={flow} onWire={(to, branch) => wire(node.id, to, branch)} onUnwire={unwire} onChange={n => setFlow(f => ({ ...f, nodes: f.nodes.map(x => (x.id === n.id ? n : x)) }))} onDelete={() => remove(node.id)} />
          : <p className="pane hint">Click a block on the canvas to change it.</p>)}
        {tab === 'tests' && <TestPanel flow={flow} apiKey={apiKey} cases={cases} setCases={c => setSaved(s => ({ ...s, cases: c }))} />}
      </aside>

      <dialog ref={box} onClose={() => setDialog(null)} aria-labelledby="dialog-title">
        {dialog === 'key' && (
          <form className="stack" method="dialog" onSubmit={applyKey}>
            <h2 id="dialog-title">Model key</h2>
            <p>An OpenRouter key works for every model marked OpenRouter. The key stays in this tab and is sent only with your runs. Reloading the page clears it.</p>
            <label className="field"><span>API key</span><input type="password" autoComplete="off" value={apiKey} onChange={e => setApiKey(e.target.value.trim())} /></label>
            <label className="field">
              <span>Model for all agents in this flow</span>
              <select value={everyModel} onChange={e => setEveryModel(e.target.value)}>
                <option value="">Keep the model each agent has now</option>
                {MODELS.map(m => <option key={m.id} value={m.id}>{m.label}</option>)}
              </select>
            </label>
            {(apiKey || serverKeys) && <p className="hint" role="status">{apiKey ? 'A key is set.' : 'This site already has a key, so you can leave the key empty.'}</p>}
            <div className="row"><button className="btn main">Save</button><button className="btn" type="button" onClick={() => setDialog(null)}>Close</button>{apiKey && <button className="btn plain" type="button" onClick={() => setApiKey('')}>Clear the key</button>}</div>
          </form>
        )}
        {dialog === 'code' && (
          <div className="stack">
            <h2 id="dialog-title">Code for {flow.name}</h2>
            <p>This is for a developer. It is the same flow as a TypeScript file for Mastra, a free library for building agents, and it runs without Stitchboard. Agents on the demo model are switched to Gemini Flash.</p>
            <pre tabIndex={0}>{code}</pre>
            <div className="row"><button className="btn main" onClick={() => copy(code)}>{copied === code ? 'Copied' : 'Copy code'}</button><button className="btn" onClick={() => setDialog(null)}>Close</button></div>
          </div>
        )}
        {dialog === 'publish' && (
          <div className="stack">
            <h2 id="dialog-title">{live ? `${flow.name} is live` : `Publish ${flow.name}`}</h2>
            {problem && <p className="error">{problem}</p>}
            {!live && (
              <>
                <p>Publishing lets another program run this flow, such as your website or an OpenClaw agent. You get an address and a secret key to give to whoever connects it.</p>
                <p className="hint">It publishes a copy. Later edits here do not change that copy until you publish again, which gives a new address and key.</p>
              </>
            )}
            {live && (
              <>
                <p>Give these two to the person who connects it. Save the key now, because it cannot be shown again. Anyone who has it can run this flow.</p>
                {([['Address', address!], ['Secret key', live.key]] as const).map(([label, value]) => (
                  <div className="field" key={label}>
                    <span>{label}</span>
                    <div className="give"><code>{value}</code><button className="btn" aria-label={`Copy the ${label.toLowerCase()}`} onClick={() => copy(value)}>{copied === value ? 'Copied' : 'Copy'}</button></div>
                  </div>
                ))}
                <details>
                  <summary>Example for a developer</summary>
                  <div className="stack">
                    <pre tabIndex={0}>{curl}</pre>
                    {flow.nodes.some(n => n.kind === 'approval') && (
                      <>
                        <p>When the answer says <code>waiting</code>, send the decision with the <code>runId</code> it gave you:</p>
                        <pre tabIndex={0}>{request('{"runId": "RUN_ID", "approved": true}')}</pre>
                      </>
                    )}
                    {realModel && !serverKeys && <p className="hint">Put your own model key in place of YOUR_MODEL_KEY. It is used for that run and not saved.</p>}
                    <div className="row"><button className="btn" onClick={() => copy(curl!)}>{copied === curl ? 'Copied' : 'Copy the example'}</button></div>
                  </div>
                </details>
              </>
            )}
            <div className="row">{!live && <button className="btn main" disabled={publishing} onClick={publish}>{publishing ? 'Publishing' : 'Publish'}</button>}<button className="btn" onClick={() => setDialog(null)}>Close</button></div>
          </div>
        )}
      </dialog>
    </div>
  );
}

export const Builder = ({ serverKeys }: { serverKeys: boolean }) => (
  <ReactFlowProvider>
    <Editor serverKeys={serverKeys} />
  </ReactFlowProvider>
);
