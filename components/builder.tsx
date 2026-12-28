'use client';

import {
  Background, BackgroundVariant, Controls, ReactFlow, ReactFlowProvider, useReactFlow,
  type Connection, type Edge, type EdgeChangeset, type NodeChangeset, type OnConnectEnd,
} from '@xyflow/react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { exportCode } from '@/lib/export';
import { BLOCK_WIDTH, WITH_FIRST, canWire, exitsOf, flowSchema, insertAfter, layout, likelySide, makeEdge, planLevels, reopen, speakers, type Branch, type Flow, type FlowNode, type NodeKind } from '@/lib/flow';
import { MODELS } from '@/lib/models-list';
import { SAMPLES, SAMPLE_MODEL } from '@/lib/samples';
import { TEMPLATES, closest } from '@/lib/templates';
import { Block, KIND, Motif, type BlockType } from './block';
import { Inspector } from './inspector';
import { RunPanel, TestPanel, type Case } from './panels';
import { post, useRun } from './use-run';

const nodeTypes = { block: Block };
const SAVE = 'stitchboard-draft-v1';
const SHELF = 'stitchboard-flows-v1';
const SEEN = 'stitchboard-seen-v1';
type Saved = {
  id: string; flow: Flow; input: string; cases: Case[];
  /** The person changed something, so it is theirs and is kept when another flow is opened. */
  mine?: boolean;
  /** A block was moved by hand, so blocks are no longer placed for them. */
  moved?: boolean;
};
const newId = () => Math.random().toString(36).slice(2, 12);
/** Reads a saved drawing. Older ones have no id and may have been arranged by hand. */
const revive = (raw: Saved): Saved => ({ id: raw.id ?? newId(), flow: reopen(raw.flow), input: String(raw.input ?? ''), cases: raw.cases ?? [], mine: raw.mine ?? true, moved: raw.moved ?? !raw.id });
const tidy = (f: Flow) => { try { return layout(structuredClone(f)); } catch { return f; } };

const CASES: Record<string, Case[]> = {
  support: [
    { input: 'I was charged twice this month', expect: 'refund request' },
    { input: 'The app shows a blank screen', expect: 'tell us a little more' },
  ],
  quote: [{ input: '3 * 500', expect: '1500' }, { input: '14 * 850 + 1200', expect: '13100' }],
  panel: [{ input: 'A tiffin subscription app', expect: 'Verdict' }],
};
const first: Saved = { id: 'first', flow: TEMPLATES[0].flow, input: TEMPLATES[0].sample, cases: CASES.support };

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

type Site = { serverKeys: boolean; /** The public site: no publishing and no web page tool. */ demoSite: boolean };

const SMALL = '(max-width: 1000px)';

function Editor({ serverKeys, demoSite }: Site) {
  const [saved, setSaved] = useState<Saved>(first);
  const [shelf, setShelf] = useState<Saved[]>([]);
  const [intro, setIntro] = useState(false);
  const [small, setSmall] = useState(false);
  /** On a phone the canvas is a strip of readable blocks that scrolls sideways. This shows the whole flow at once. */
  const [whole, setWhole] = useState(false);
  const [side, setSide] = useState<Branch>();
  const [picked, setPicked] = useState<string | null>(null);
  /** The bar over the canvas. It goes away when a block is added or the flow runs. A brief one also listens to Cmd+Z. */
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

  const setFlow = useCallback((fn: (f: Flow) => Flow, moved = false) => setSaved(s => {
    const next = fn(s.flow);
    if (next === s.flow) return s;
    // Blocks are placed again after each change to the wires, until the person places one by hand.
    const place = !moved && !s.moved && next.edges !== s.flow.edges;
    return { ...s, mine: true, moved: s.moved || moved, flow: place ? tidy(next) : next };
  }), []);

  const area = flow.nodes.reduce((b, n) => ({ x0: Math.min(b.x0, n.x), y0: Math.min(b.y0, n.y), x1: Math.max(b.x1, n.x + BLOCK_WIDTH), y1: Math.max(b.y1, n.y + 125) }), { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity });
  const zoom = Math.max(0.5, Math.min(0.8, 280 / (area.y1 - area.y0)));
  const strip = small && !whole ? { width: (area.x1 - area.x0) * zoom + 40, height: (area.y1 - area.y0) * zoom + 40, view: { x: 20 - area.x0 * zoom, y: 20 - area.y0 * zoom, zoom } } : null;
  const scroller = useRef<HTMLDivElement>(null);
  /** Brings a block to the middle of the strip, or fits the whole flow on a big screen. */
  const fit = useCallback((id?: string) => setTimeout(() => {
    const el = scroller.current;
    const at = el?.querySelector(`.react-flow__node[data-id="${id ?? 'start'}"]`)?.getBoundingClientRect();
    if (!window.matchMedia(SMALL).matches || (el && el.scrollWidth <= el.clientWidth)) void view.fitView({ padding: '28px', duration: 300 });
    else if (el && at) el.scrollTo({ left: el.scrollLeft + at.left - (id ? (el.clientWidth - at.width) / 2 : 20), behavior: 'smooth' });
  }, 80), [view]);

  // The draft lives in this browser. It is read once, and nothing is written before that, or the example would replace it.
  useEffect(() => {
    try {
      const raw = JSON.parse(localStorage.getItem(SAVE) ?? 'null');
      if (raw) setSaved(revive(raw));
    } catch {}
    try { setShelf((JSON.parse(localStorage.getItem(SHELF) ?? '[]') as Saved[]).map(revive)); } catch {}
    try { setIntro(!localStorage.getItem(SEEN)); } catch {}
    setReady(true);
    const media = window.matchMedia(SMALL);
    const measure = () => setSmall(media.matches);
    measure();
    media.addEventListener('change', measure);
    return () => media.removeEventListener('change', measure);
  }, []);
  useEffect(() => { if (ready) fit(); }, [ready, small, whole, fit]);
  useEffect(() => {
    if (!ready) return;
    try {
      localStorage.setItem(SAVE, JSON.stringify(saved));
      localStorage.setItem(SHELF, JSON.stringify(shelf));
      setKept(true);
    } catch { setKept(false); }
  }, [ready, saved, shelf]);
  // On a phone, follow the run along the strip.
  const active = run.order.findLast(id => run.trace[id].state !== 'skipped');
  useEffect(() => { if (active && small) fit(active); }, [active, small, fit]);
  // Cmd+Z or Ctrl+Z brings back a deleted block. In a text box it keeps its usual meaning.
  useEffect(() => {
    if (!undo?.brief) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== 'z' || !(e.metaKey || e.ctrlKey) || e.shiftKey || (e.target as HTMLElement).closest('input, textarea, select')) return;
      e.preventDefault();
      undo.run();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [undo]);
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
    setSide(undefined);
    setTab('block');
  };
  // On a small screen the panel sits under the canvas. Bring it into view when its content changes.
  const show = (t: typeof tab) => {
    setTab(t);
    if (window.matchMedia(SMALL).matches) requestAnimationFrame(() => panel.current?.scrollIntoView({ block: 'start', behavior: 'smooth' }));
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
    if (moved.size) setFlow(f => ({ ...f, nodes: f.nodes.map(n => (moved.has(n.id) ? { ...n, ...moved.get(n.id)! } : n)) }), true);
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

  const target = flow.nodes.find(n => n.id === picked);
  const splits = !!target && exitsOf(target).length > 1;
  const addSide = splits ? (side ?? likelySide(flow, target)) : undefined;
  const add = (kind: NodeKind) => {
    const n = Array.from({ length: 40 }, (_, i) => i + 1).find(i => !flow.nodes.some(x => x.id === `${kind}_${i}`));
    const block = fresh(kind, `${kind}_${n}`);
    if (block.kind === 'agent') {
      block.model = flow.nodes.findLast(x => x.kind === 'agent')?.model ?? (everyModel || block.model);
      if (picked && speakers(flow, picked).some(x => x.kind !== 'start')) block.prompt = WITH_FIRST;
    }
    setFlow(f => insertAfter(f, picked, block, addSide));
    setUndo(null);
    setSide(undefined);
    fit(block.id);
    setPicked(block.id);
    show('block');
  };

  /** Puts another drawing on the canvas. The one that was there goes to the list if the person worked on it. */
  const swap = (next: Saved, note = '') => {
    const now = latest.current;
    reset();
    setPicked(null);
    setTab('run');
    setShelf(list => [...(now.mine ? [now] : []), ...list.filter(x => x.id !== now.id && x.id !== next.id)]);
    setUndo({
      text: `Opened ${next.flow.name || 'My flow'}.${note ? ` ${note}` : ''}${now.mine ? ` Your flow "${now.flow.name || 'My flow'}" is kept in the list "Your flows".` : ''}`,
      button: `Go back to ${now.flow.name || 'My flow'}`, run: () => swap(now),
    });
    setSaved(next);
    fit();
  };
  const open = (f: Flow, sample: string, tests: Case[], note = '') => swap({ id: newId(), flow: structuredClone(f), input: sample, cases: tests }, note);
  const drop = (gone: Saved) => {
    setShelf(list => list.filter(x => x.id !== gone.id));
    setUndo({ text: `Deleted ${gone.flow.name || 'My flow'}.`, button: 'Undo', brief: true, run: () => { setUndo(null); setShelf(list => [gone, ...list.filter(x => x.id !== gone.id)]); } });
  };
  const start = () => {
    if (needsKey) return askKey();
    setUndo(null);
    setTab('run');
    if (input.trim()) void go(flow, input, apiKey);
    else requestAnimationFrame(() => panel.current?.querySelector('textarea')?.focus());
  };

  const draft = async () => {
    setDrafting(true);
    setNote('');
    try {
      const r = ideaModel === 'demo' ? closest(idea) : await post<{ flow: Flow; sample: string; note?: string }>('/api/draft', { description: idea, model: ideaModel }, apiKey);
      open(r.flow, r.sample, [], r.note);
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
  const node = target;
  const copy = (text: string) => navigator.clipboard.writeText(text).then(() => setCopied(text), () => setCopied(''));
  const untouched = flow.edges.length === 0 && flow.nodes.length === 2;
  const realModel = flow.nodes.some(n => n.kind === 'agent' && n.model !== 'demo');
  const needsKey = realModel && !apiKey && !serverKeys;
  const hasKey = !!apiKey || serverKeys;
  const demoOnly = !realModel && flow.nodes.some(n => n.kind === 'agent');
  const address = live && `${location.origin}/api/v1/flows/${live.id}/run`;
  const request = (data: string) => live && [`curl -X POST ${address}`, `-H "Authorization: Bearer ${live.key}"`, '-H "Content-Type: application/json"', ...(realModel && !serverKeys ? ['-H "x-model-key: YOUR_MODEL_KEY"'] : []), `-d '${data}'`].join(' \\\n  ');
  const curl = request('{"input": "Hello"}');
  /** With only demo agents, a key alone would change nothing, so a real model is suggested with it. */
  const askKey = () => {
    if (!apiKey && !realModel && flow.nodes.some(n => n.kind === 'agent')) setEveryModel(SAMPLE_MODEL);
    setDialog('key');
  };
  const applyKey = () => {
    if (!everyModel) return;
    setFlow(f => ({ ...f, nodes: f.nodes.map(n => (n.kind === 'agent' ? { ...n, model: everyModel } : n)) }));
    setIdeaModel(everyModel);
  };

  const describe = (
    <section className="group" key="describe">
      <h2>Describe a job</h2>
      <textarea aria-label="What should the agents do?" placeholder="Read a job post, write a cover note, and ask me before sending" value={idea} maxLength={2000} onChange={e => setIdea(e.target.value)} />
      <label className="field">
        <span>Drafted by</span>
        <select value={ideaModel} onChange={e => setIdeaModel(e.target.value)}>{MODELS.map(m => <option key={m.id} value={m.id}>{m.label}</option>)}</select>
      </label>
      {ideaModel === 'demo' && <p className="hint">The demo model cannot write flows. You would get the closest example. <button className="btn plain" onClick={askKey}>Add model key</button> to have your own written.</p>}
      <button className="btn" disabled={drafting || idea.trim().length < 8} onClick={draft}>{drafting ? 'Drafting, up to a minute' : ideaModel === 'demo' ? 'Open the closest example' : 'Draft the flow'}</button>
      {note && <p className="hint" role="status">{note}</p>}
    </section>
  );
  const blocks = (
    <section className="group" key="blocks">
      <h2>Add a block</h2>
      <p className="hint">{!node ? 'Select a block on the canvas first. Then click one here to add it after that block.' : node.kind === 'end' ? 'Nothing can come after End. Select another block first.' : `Click one to add it after "${node.name}"${splits ? ', on this side:' : '.'}`}</p>
      {splits && (
        <div className="sides" role="radiogroup" aria-label={`Side of ${node!.name}`}>
          {exitsOf(node!).map(b => <button key={b} role="radio" aria-checked={addSide === b} onClick={() => setSide(b)}>If {b === 'yes' ? 'Yes' : 'No'}</button>)}
        </div>
      )}
      {(['agent', 'check', 'approval', 'text', 'end'] as NodeKind[]).map(k => (
        <button key={k} className="pick" data-kind={k} onClick={() => add(k)}>
          <span className="stamp"><Motif kind={k} /></span>
          <b>{KIND[k].label}</b>
          <small>{KIND[k].about}</small>
        </button>
      ))}
    </section>
  );
  const yours = shelf.length > 0 && (
    <section className="group" key="yours">
      <h2>Your flows</h2>
      <p className="hint">Kept in this browser only.</p>
      {shelf.map(s => (
        <div className="wire" key={s.id}>
          <button className="mine" onClick={() => swap(s)}>{s.flow.name || 'My flow'}</button>
          <button className="btn plain" aria-label={`Delete ${s.flow.name}`} onClick={() => drop(s)}>Delete</button>
        </div>
      ))}
    </section>
  );
  const free = (
    <section className="group" key="free">
      <h2>Try without a key</h2>
      {TEMPLATES.map(t => (
        <button key={t.key} className="pick" style={{ gridTemplateColumns: '1fr' }} onClick={() => { setNote(''); open(t.flow, t.sample, CASES[t.key]); }}>
          <b>{t.flow.name}</b>
          <small style={{ gridColumn: 1 }}>{t.about}</small>
        </button>
      ))}
    </section>
  );
  const readyMade = (
    <section className="group" key="ready">
      <h2>Ready-made flows</h2>
      <p className="hint">{serverKeys ? 'Tested on Claude Haiku 5.5. Each comes with 10 tests.' : 'Tested on Claude Haiku 5.5. Each comes with 10 tests and needs an OpenRouter key.'}</p>
      {SAMPLES.map(s => (
        <button key={s.key} className="pick" style={{ gridTemplateColumns: '1fr' }} onClick={() => { setNote(''); open(s.flow, s.sample, s.cases); }}>
          <b>{s.flow.name}</b>
          <small style={{ gridColumn: 1 }}>{s.about}</small>
        </button>
      ))}
    </section>
  );

  const toast = undo && <p className="toast" role="status"><span>{undo.text}</span> <button className="btn plain" onClick={undo.run}>{undo.button}</button><button className="btn plain" onClick={() => setUndo(null)}>Dismiss</button></p>;

  /** Only on the public site: a copy that someone runs for themselves is theirs. */
  const credit = demoSite && (
    <small className="credit">
      Built by <a href="https://dakshdhama.in" target="_blank" rel="noreferrer">Daksh Dhama</a>
      <a href="https://github.com/DaX-523/stitchboard" target="_blank" rel="noreferrer">Code on GitHub</a>
    </small>
  );

  return (
    <div className="app" data-tab={tab}>
      <div className="top">
      <header className="bar">
        <h1>Stitchboard</h1>
        <input aria-label="Flow name" value={flow.name} maxLength={80} onChange={e => setFlow(f => ({ ...f, name: e.target.value }))} />
        <span className="space">{ready && <small className="saved" role="status">{kept ? 'Saved in this browser' : 'Not saved: this browser blocks storage'}</small>}</span>
        {!small && credit}
        <button onClick={() => { setNote(''); open(EMPTY_FLOW, '', []); setPicked('start'); setSide(undefined); show('add'); }}>New flow</button>
        <button onClick={askKey}>{apiKey ? 'Change model key' : 'Add model key'}</button>
        <button disabled={!!broken} onClick={() => setDialog('code')}>Get code</button>
        {!demoSite && <button disabled={!!broken} onClick={() => { setLive(null); setProblem(''); setDialog('publish'); }}>Publish</button>}
        <button className="go" disabled={run.busy || !!broken} onClick={start}>{run.busy ? 'Running' : 'Run'}</button>
      </header>
      {intro && (
        <p className="intro">
          <span><b>Draw a team of AI agents, run it and test it, without code.</b> Each block is one step. Press Run to try this example, or New flow to build your own.</span>
          <button className="btn" onClick={() => { setIntro(false); try { localStorage.setItem(SEEN, '1'); } catch {} }}>Got it</button>
        </p>
      )}
      </div>

      <aside className="side left">
        {hasKey && !small ? [describe, blocks, yours, readyMade, free] : [blocks, yours, free, describe, readyMade]}
      </aside>

      <main className="canvas">
        {!small && toast}
        <div className={strip ? 'strip' : 'board'} ref={scroller}>
        <div style={strip ? { minWidth: '100%', width: strip.width, height: strip.height } : { height: '100%' }}>
        <ReactFlow
          key={strip ? 'strip' : 'board'} {...(strip ? { viewport: strip.view } : {})}
          panOnDrag={!small} nodesDraggable={!small} preventScrolling={!small} zoomOnScroll={!small} zoomOnPinch={!small} zoomOnDoubleClick={!small}
          nodes={nodes} edges={edges} nodeTypes={nodeTypes}
          onNodesChange={onNodesChange} onEdgesChange={onEdgesChange} onConnect={onConnect} onConnectEnd={onConnectEnd} elevateNodesOnSelect={false} elevateEdgesOnSelect={false}
          onNodeClick={(_e, n) => pick(n.id)}
          onPaneClick={() => { setPicked(null); setSide(undefined); }}
          deleteKeyCode={['Backspace', 'Delete']} minZoom={0.2} fitView fitViewOptions={{ padding: '28px' }} proOptions={{ hideAttribution: false }}
        >
          <Background variant={BackgroundVariant.Dots} gap={22} size={1.6} color="#c3cbe4" />
          {!small && <Controls showInteractive={false} />}
        </ReactFlow>
        </div>
        </div>
        <div className="row tidy">
          {flow.edges.some(e => e.id === pickedEdge) && <button className="btn bad" onClick={() => unwire(pickedEdge!)}>Delete wire</button>}
          {small
            ? flow.nodes.length > 2 && <button className="btn" onClick={() => setWhole(w => !w)}>{whole ? 'Bigger blocks' : 'See the whole flow'}</button>
            : !broken && <button className="btn" onClick={() => { setSaved(s => ({ ...s, moved: false, flow: tidy(s.flow) })); fit(); }}>Tidy up</button>}
        </div>
      </main>

      <aside className="side right" ref={panel}>
        <div className="tabs" role="tablist">
          {(['add', 'block', 'run', 'tests'] as const).map(t => (
            <button key={t} role="tab" className={t === 'add' ? 'small-only' : ''} aria-selected={tab === t || (!small && tab === 'add' && t === 'run')} onClick={() => setTab(t)}>{{ add: 'Add', run: 'Run', block: 'Block', tests: 'Tests' }[t]}</button>
          ))}
        </div>
        {small && toast}
        {broken && (untouched
          ? <p className="next">Next, describe a job or add a block. A new block is joined to Start and End for you.</p>
          : <p className="error" style={{ padding: '14px 16px 0' }}>{broken}</p>)}
        {(tab === 'run' || tab === 'add') && (
          <RunPanel flow={flow} run={run} needsKey={needsKey} demoOnly={demoOnly} demoSite={demoSite} onAddKey={askKey} input={input} setInput={v => setSaved(s => ({ ...s, input: v }))} onRun={start}
            onAnswer={approved => void go(flow, input, apiKey, { runId: run.outcome!.runId, node: run.outcome!.waitingFor!, approved })} />
        )}
        {tab === 'block' && (node
          ? <Inspector key={node.id} node={node} flow={flow} webTool={!demoSite} onWire={(to, branch) => wire(node.id, to, branch)} onUnwire={unwire} onChange={n => setFlow(f => ({ ...f, nodes: f.nodes.map(x => (x.id === n.id ? n : x)) }))} onDelete={() => remove(node.id)} />
          : <p className="pane hint">Click a block on the canvas to change it.</p>)}
        {tab === 'tests' && <TestPanel flow={flow} apiKey={apiKey} needsKey={needsKey} demoOnly={demoOnly} demoSite={demoSite} onAddKey={askKey} cases={cases} setCases={c => setSaved(s => ({ ...s, mine: true, cases: c }))} />}
      </aside>

      {small && credit && <footer>{credit}</footer>}
      <dialog ref={box} onClose={() => setDialog(null)} aria-labelledby="dialog-title">
        {dialog === 'key' && (
          <form className="stack" method="dialog" onSubmit={applyKey}>
            <h2 id="dialog-title">Model key</h2>
            <p>A key lets the agents use a real AI model. You pay the company that gave you the key. With the cheaper models in this list, one run costs well under a cent.</p>
            <p>The easiest is <a href="https://openrouter.ai/keys" target="_blank" rel="noreferrer">a key from OpenRouter</a>, one account for models from many companies. A key from Google, OpenAI, Anthropic or Groq works too, with the models marked with that name.</p>
            <p className="hint">This page forgets the key when you reload or close it. Each run sends it through this site's server to the model company, and the server does not save it.{demoSite && ' To be safe, make a new key with a small spending limit, and delete it when you are done.'}</p>
            {demoSite && <p className="hint">Stitchboard is made by <a href="https://dakshdhama.in" target="_blank" rel="noreferrer">Daksh Dhama</a>.</p>}
            <label className="field"><span>API key</span><input type="password" autoComplete="off" value={apiKey} onChange={e => setApiKey(e.target.value.trim())} /></label>
            <label className="field">
              <span>Model for all agents in this flow</span>
              <select value={everyModel} onChange={e => setEveryModel(e.target.value)}>
                <option value="">Keep the model each agent has now</option>
                {MODELS.map(m => <option key={m.id} value={m.id}>{m.label}</option>)}
              </select>
            </label>
            {(apiKey || serverKeys) && <p className="hint" role="status">{apiKey ? 'A key is set.' : 'This site already has a key, so you can leave the key empty.'}</p>}
            {!hasKey && everyModel !== 'demo' && <p className="hint">Paste a key to save.</p>}
            <div className="row"><button className="btn main" disabled={!hasKey && everyModel !== 'demo'}>Save</button><button className="btn" type="button" onClick={() => setDialog(null)}>Close</button>{apiKey && <button className="btn plain" type="button" onClick={() => setApiKey('')}>Clear the key</button>}</div>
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

export const Builder = (site: Site) => (
  <ReactFlowProvider>
    <Editor {...site} />
  </ReactFlowProvider>
);
