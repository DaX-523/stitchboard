'use client';

import { useRef } from 'react';
import { OPS, TOOL_IDS, canWire, exitsOf, speakers, type Branch, type Flow, type FlowNode } from '@/lib/flow';
import { MODELS } from '@/lib/models-list';
import { KIND } from './block';

const TOOL_LABEL: Record<(typeof TOOL_IDS)[number], string> = { calculator: 'Calculator', read_page: 'Read a web page', current_time: 'Date and time' };
const OP_LABEL: Record<(typeof OPS)[number], string> = { contains: 'contains', not_contains: 'does not contain', equals: 'is exactly' };

type WireProps = { flow: Flow; node: FlowNode; onWire: (to: string, branch: Branch) => void; onUnwire: (edge: string) => void };

/** The same wires as on the canvas, as a list. It works by touch and by keyboard. */
function Wires({ flow, node, onWire, onUnwire }: WireProps) {
  const name = (id: string) => flow.nodes.find(n => n.id === id)?.name ?? id;
  return (
    <>
      {exitsOf(node).map(branch => {
        const label = branch ? `If ${branch === 'yes' ? 'Yes' : 'No'}, go to` : 'Then go to';
        const out = flow.edges.filter(e => e.from === node.id && e.branch === branch);
        const open = flow.nodes.filter(n => canWire(flow, node.id, n.id) && !out.some(e => e.to === n.id));
        return (
          <div className="field" key={label}>
            <span>{label}</span>
            {out.map(e => (
              <div className="wire" key={e.id}>
                <span>{name(e.to)}</span>
                <button className="btn plain" aria-label={`Remove the wire to ${name(e.to)}`} onClick={() => onUnwire(e.id)}>Remove</button>
              </div>
            ))}
            {open.length > 0 && (
              <select aria-label={`${label}: add a block`} value="" onChange={e => onWire(e.target.value, branch)}>
                <option value="" disabled>{out.length ? 'Also go to another block' : 'Choose the next block'}</option>
                {open.map(n => <option key={n.id} value={n.id}>{n.name}</option>)}
              </select>
            )}
            {!open.length && !out.length && <span className="hint">Add another block first.</span>}
          </div>
        );
      })}
    </>
  );
}

/** A text box with buttons that put in the words of other blocks, by the names the person gave them. */
function Template({ label, rows, value, max, flow, node, onChange }: { label: string; rows: number; value: string; max: number; flow: Flow; node: FlowNode; onChange: (v: string) => void }) {
  const box = useRef<HTMLTextAreaElement>(null);
  const start = flow.nodes.find(n => n.kind === 'start')!;
  const before = flow.edges.filter(e => e.to === node.id && e.from !== start.id).map(e => flow.nodes.find(n => n.id === e.from)!);
  const parts: [string, string][] = [['start', start.name], ...before.filter((n, i) => before.indexOf(n) === i).map(n => [n.id, n.name] as [string, string])];
  const insert = (id: string) => {
    const [from, to] = [box.current?.selectionStart ?? value.length, box.current?.selectionEnd ?? value.length];
    onChange(`${value.slice(0, from)}{{${id}}}${value.slice(to)}`.slice(0, max));
    box.current?.focus();
  };
  return (
    <>
      <label className="field">
        <span>{label}</span>
        <textarea ref={box} rows={rows} value={value} maxLength={max} onChange={e => onChange(e.target.value)} />
      </label>
      <div className="row insert">
        <span className="hint">Put in the text of</span>
        {parts.map(([id, name]) => <button key={id} className="btn" title={`{{${id}}}`} onClick={() => insert(id)}>{name}</button>)}
      </div>
      <p className="hint"><code>{'{{input}}'}</code> is whatever came from the block before. <code>{'{{start}}'}</code> is {start.name}, the first message.</p>
    </>
  );
}

export function Inspector({ flow, node, webTool, onWire, onUnwire, onChange, onDelete }: WireProps & { webTool: boolean; onChange: (n: FlowNode) => void; onDelete: () => void }) {
  const heard = flow.edges.filter(e => e.to === node.id).flatMap(e => speakers(flow, e.from)).filter((n, i, all) => all.indexOf(n) === i);
  const heardNames = heard.map(n => `"${n.name}"`).join(' and ');
  const first = flow.nodes.find(n => n.kind === 'start')!;
  const set = (patch: object) => onChange({ ...node, ...patch } as FlowNode);
  const deaf = node.kind === 'agent' && heard.length > 0 && !heard.includes(first) && !/\{\{\s*start\s*\}\}/.test(node.prompt);
  const before = flow.edges.filter(e => e.to === node.id).map(e => `"${flow.nodes.find(n => n.id === e.from)?.name}"${e.branch ? `, if ${e.branch === 'yes' ? 'Yes' : 'No'}` : ''}`);
  const custom = node.kind === 'agent' && !MODELS.some(m => m.id === node.model);
  return (
    <div className="pane">
      <div>
        <h2>{KIND[node.kind].label} block</h2>
        {before.length > 0 && <p className="hint">Comes after {before.join(' and ')}.</p>}
      </div>
      <label className="field">
        <span>Name</span>
        <input value={node.name} maxLength={60} onChange={e => set({ name: e.target.value })} />
      </label>

      {node.kind === 'agent' && (
        <>
          <label className="field">
            <span>Instructions</span>
            <textarea rows={6} value={node.instructions} maxLength={6000} onChange={e => set({ instructions: e.target.value })} />
          </label>
          <p className="hint">The model does not know your business. Write down the facts it needs, or it may make them up.</p>
          <Template label="Message to the agent" rows={5} max={4000} value={node.prompt} flow={flow} node={node} onChange={prompt => set({ prompt })} />
          {deaf && (
            <p className="note">
              This agent gets only the text of {heardNames}. It does not see "{first.name}", the first message.{' '}
              <button className="btn plain" onClick={() => set({ prompt: `First message:\n{{start}}\n\n${node.prompt.trim() === '{{input}}' ? 'From the step before:\n' : ''}${node.prompt}` })}>Add the first message</button>
            </p>
          )}
          <label className="field">
            <span>Model</span>
            <select value={custom ? 'custom' : node.model} onChange={e => set({ model: e.target.value === 'custom' ? 'openrouter/' : e.target.value })}>
              {MODELS.map(m => <option key={m.id} value={m.id}>{m.label}</option>)}
              <option value="custom">Another model</option>
            </select>
          </label>
          {custom && (
            <label className="field">
              <span>Model id</span>
              <input value={node.model} maxLength={120} placeholder="provider/model" onChange={e => set({ model: e.target.value })} />
            </label>
          )}
          <fieldset style={{ border: 0, padding: 0, margin: 0 }} className="field">
            <span>Tools</span>
            {TOOL_IDS.filter(t => webTool || t !== 'read_page').map(t => (
              <label key={t} className="row">
                <input type="checkbox" style={{ width: 'auto' }} checked={node.tools.includes(t)} onChange={e => set({ tools: e.target.checked ? [...node.tools, t] : node.tools.filter(x => x !== t) })} />
                {TOOL_LABEL[t]}
              </label>
            ))}
          </fieldset>
        </>
      )}
      {node.kind === 'check' && (
        <>
          <label className="field">
            <span>Go to Yes when the text {heardNames && `of ${heardNames} `}</span>
            <select value={node.op} onChange={e => set({ op: e.target.value })}>{OPS.map(o => <option key={o} value={o}>{OP_LABEL[o]}</option>)}</select>
          </label>
          <label className="field">
            <span>This word or phrase</span>
            <input value={node.value} maxLength={200} onChange={e => set({ value: e.target.value })} />
          </label>
          <p className="hint">Big and small letters count as the same. The text itself does not change: the next block gets what this check read.</p>
        </>
      )}
      {node.kind === 'approval' && (
        <label className="field">
          <span>Question to ask</span>
          <input value={node.question} maxLength={300} onChange={e => set({ question: e.target.value })} />
        </label>
      )}
      {node.kind === 'text' && (
        <>
          <Template label="Text to hand on" rows={5} max={4000} value={node.template} flow={flow} node={node} onChange={template => set({ template })} />
        </>
      )}
      {(node.kind === 'start' || node.kind === 'end') && <p className="hint">{KIND[node.kind].about}.</p>}
      {node.kind !== 'end' && <Wires flow={flow} node={node} onWire={onWire} onUnwire={onUnwire} />}
      {node.kind !== 'start' && <button className="btn bad" onClick={onDelete}>Delete block</button>}
    </div>
  );
}
