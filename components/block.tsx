'use client';

import { Handle, Position, type NodeProps, type Node } from '@xyflow/react';
import type { FlowNode, NodeKind } from '@/lib/flow';

export type BlockState = 'idle' | 'running' | 'done' | 'skipped' | 'waiting' | 'failed';
export type BlockData = { node: FlowNode; state: BlockState; ms?: number };
export type BlockType = Node<BlockData, 'block'>;

export const KIND: Record<NodeKind, { label: string; about: string }> = {
  start: { label: 'Start', about: 'The message that begins the flow' },
  agent: { label: 'Agent', about: 'An AI model that follows your instructions' },
  check: { label: 'Check', about: 'Looks for a word, then goes Yes or No' },
  approval: { label: 'Approval', about: 'Stops until a person answers' },
  text: { label: 'Text', about: 'Hands on a text you write, with no AI' },
  end: { label: 'End', about: 'The result of the flow' },
};

export const took = (ms: number) => (ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`);

/** Six block-print motifs, one per kind, drawn on a 24 by 24 stamp. */
export function Motif({ kind }: { kind: NodeKind }) {
  const petals = (n: number, d: string) => Array.from({ length: n }, (_, i) => <path key={i} d={d} transform={`rotate(${(360 / n) * i} 12 12)`} />);
  return (
    <svg viewBox="0 0 24 24" className="motif" aria-hidden="true">
      {kind === 'start' && <>{petals(8, 'M12 2.5l1.4 4h-2.8z')}<circle cx="12" cy="12" r="4" /></>}
      {kind === 'agent' && <>{petals(6, 'M12 2c2.4 2.6 2.4 5 0 7.4C9.6 7 9.6 4.6 12 2z')}<circle cx="12" cy="12" r="1.9" /></>}
      {kind === 'check' && <><path d="M12 2.500L21.5 12 12 21.500z" /><path d="M10.3 4.200v15.600L2.5 12z" opacity=".55" /></>}
      {kind === 'approval' && <><path d="M8.5 3h7l-1.7 8.500h-3.600z" /><path d="M5 13.500h14v3.500H5zM4 19h16v2.200H4z" /></>}
      {kind === 'text' && <path d="M4 4.500h16v2.600H4zM4 10.700h11v2.600H4zM4 16.900h14v2.600H4z" />}
      {kind === 'end' && <><path d="M3 3h18v18H3zm3 3v12h12V6z" fillRule="evenodd" /><path d="M12 8l4 4-4 4-4-4z" /></>}
    </svg>
  );
}

const summary = (n: FlowNode) =>
  n.kind === 'agent' ? n.instructions
  : n.kind === 'check' ? `${n.op === 'equals' ? 'Is exactly' : n.op === 'contains' ? 'Contains' : 'Does not contain'} “${n.value}”`
  : n.kind === 'approval' ? n.question
  : n.kind === 'text' ? n.template
  : '';

const STATE: Record<BlockState, string> = { idle: '', running: 'Running', done: 'Done', skipped: 'Skipped', waiting: 'Waiting for you', failed: 'Failed' };

export function Block({ data, selected }: NodeProps<BlockType>) {
  const { node, state, ms } = data;
  const splits = node.kind === 'check' || node.kind === 'approval';
  const text = summary(node);
  return (
    <div className="block" data-kind={node.kind} data-state={state} data-selected={selected}>
      {node.kind !== 'start' && <Handle type="target" position={Position.Left} />}
      <div className="block-head">
        <span className="stamp"><Motif kind={node.kind} /></span>
        <strong>{node.name}</strong>
      </div>
      {text && <p>{text}</p>}
      {state !== 'idle' && <span className="block-state">{STATE[state]}{state === 'done' && ms !== undefined ? ` in ${took(ms)}` : ''}</span>}
      {splits ? (
        <>
          <Handle type="source" id="yes" position={Position.Right} style={{ top: '34%' }} />
          <span className="port" style={{ top: '34%' }}>Yes</span>
          <Handle type="source" id="no" position={Position.Right} style={{ top: '74%' }} />
          <span className="port" style={{ top: '74%' }}>No</span>
        </>
      ) : (
        node.kind !== 'end' && <Handle type="source" position={Position.Right} />
      )}
    </div>
  );
}
