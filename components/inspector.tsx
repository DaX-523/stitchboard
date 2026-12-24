'use client';

import { OPS, TOOL_IDS, type FlowNode } from '@/lib/flow';
import { MODELS } from '@/lib/models-list';
import { KIND } from './block';

const TOOL_LABEL: Record<(typeof TOOL_IDS)[number], string> = { calculator: 'Calculator', read_page: 'Read a web page', current_time: 'Date and time' };
const OP_LABEL: Record<(typeof OPS)[number], string> = { contains: 'contains', not_contains: 'does not contain', equals: 'is exactly' };

export function Inspector({ node, sources, onChange, onDelete }: { node: FlowNode; sources: string[]; onChange: (n: FlowNode) => void; onDelete: () => void }) {
  const set = (patch: object) => onChange({ ...node, ...patch } as FlowNode);
  const names = ['input', 'start', ...sources.filter(s => s !== 'start')];
  const custom = node.kind === 'agent' && !MODELS.some(m => m.id === node.model);
  return (
    <div className="pane">
      <h2>{KIND[node.kind].label} block</h2>
      <label className="field">
        <span>Name</span>
        <input value={node.name} maxLength={60} onChange={e => set({ name: e.target.value })} />
      </label>

      {node.kind === 'agent' && (
        <>
          <label className="field">
            <span>Instructions</span>
            <textarea rows={6} value={node.instructions} onChange={e => set({ instructions: e.target.value })} />
          </label>
          <label className="field">
            <span>Message to the agent</span>
            <textarea rows={2} value={node.prompt} onChange={e => set({ prompt: e.target.value })} />
          </label>
          <p className="hint">You can use {names.map((n, i) => <span key={n}>{i ? ', ' : ''}<code>{`{{${n}}}`}</code></span>)}.</p>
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
              <input value={node.model} placeholder="provider/model" onChange={e => set({ model: e.target.value })} />
            </label>
          )}
          <fieldset style={{ border: 0, padding: 0, margin: 0 }} className="field">
            <span>Tools</span>
            {TOOL_IDS.map(t => (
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
            <span>Go to Yes when the text</span>
            <select value={node.op} onChange={e => set({ op: e.target.value })}>{OPS.map(o => <option key={o} value={o}>{OP_LABEL[o]}</option>)}</select>
          </label>
          <label className="field">
            <span>This word or phrase</span>
            <input value={node.value} maxLength={200} onChange={e => set({ value: e.target.value })} />
          </label>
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
          <label className="field">
            <span>Template</span>
            <textarea rows={5} value={node.template} onChange={e => set({ template: e.target.value })} />
          </label>
          <p className="hint">You can use {names.map((n, i) => <span key={n}>{i ? ', ' : ''}<code>{`{{${n}}}`}</code></span>)}.</p>
        </>
      )}
      {(node.kind === 'start' || node.kind === 'end') && <p className="hint">{KIND[node.kind].about}.</p>}
      {node.kind !== 'start' && <button className="btn bad" onClick={onDelete}>Delete block</button>}
    </div>
  );
}
