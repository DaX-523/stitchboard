'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { NodeResult, RunEvent, RunOutcome } from '@/lib/engine';
import type { Flow } from '@/lib/flow';
import type { BlockState } from './block';

export type Trace = { state: BlockState; result?: NodeResult; ms?: number; tokens?: number; toolCalls?: string[]; question?: string; text?: string; error?: string };
export type RunState = { busy: boolean; trace: Record<string, Trace>; order: string[]; outcome?: RunOutcome };

const EMPTY: RunState = { busy: false, trace: {}, order: [] };
const WAITING = 'stitchboard-waiting-v1';

export const headers = (apiKey: string) => ({ 'content-type': 'application/json', ...(apiKey ? { 'x-model-key': apiKey } : {}) });

/** The server answers in JSON. The firewall in front of it does not. */
export async function problemOf(res: Response): Promise<string> {
  const said = await res.json().then(d => d.error as string, () => '');
  return said || (res.status === 429 ? 'Too many requests from your network. Wait 10 minutes and try again.' : `The server answered ${res.status}.`);
}

export async function post<T>(url: string, body: unknown, apiKey = ''): Promise<T> {
  const res = await fetch(url, { method: 'POST', headers: headers(apiKey), body: JSON.stringify(body) });
  if (!res.ok) throw new Error(await problemOf(res));
  return (await res.json()) as T;
}

export function useRun() {
  const [run, setRun] = useState<RunState>(EMPTY);
  const [ready, setReady] = useState(false);
  const abort = useRef<AbortController | null>(null);

  // A run that waits for an answer is remembered in this browser, so a reload does not lose the question.
  useEffect(() => {
    try {
      const kept = JSON.parse(localStorage.getItem(WAITING) ?? 'null') as RunState | null;
      if (kept?.outcome?.status === 'waiting') setRun(kept);
    } catch {}
    setReady(true);
  }, []);
  useEffect(() => {
    if (!ready || run.busy) return;
    try {
      if (run.outcome?.status === 'waiting') localStorage.setItem(WAITING, JSON.stringify(run));
      else localStorage.removeItem(WAITING);
    } catch {}
  }, [ready, run]);

  const put = (node: string, t: Partial<Trace> & { state: BlockState }) =>
    setRun(r => ({ ...r, trace: { ...r.trace, [node]: { ...r.trace[node], ...t } }, order: r.order.includes(node) ? r.order : [...r.order, node] }));

  const go = useCallback(async (flow: Flow, input: string, apiKey: string, answer?: { runId: string; node: string; approved: boolean }) => {
    abort.current?.abort();
    const ctl = (abort.current = new AbortController());
    setRun(r => (answer ? { ...r, busy: true, outcome: undefined } : { ...EMPTY, busy: true }));
    const end = (outcome: RunOutcome) => setRun(r => ({ ...r, busy: false, outcome }));
    try {
      const res = await fetch('/api/run', { method: 'POST', headers: headers(apiKey), signal: ctl.signal, body: JSON.stringify({ flow, input, answer }) });
      if (!res.ok || !res.body) throw new Error(await problemOf(res));
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      let rest = '';
      let ended = false;
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        const lines = (rest + value).split('\n');
        rest = lines.pop()!;
        for (const line of lines) {
          const e = JSON.parse(line) as RunEvent | ({ type: 'outcome' } & RunOutcome);
          if (e.type === 'started') put(e.node, { state: 'running' });
          else if (e.type === 'finished') put(e.node, { state: e.result.status, result: e.result, ms: e.ms, tokens: e.tokens, toolCalls: e.toolCalls });
          else if (e.type === 'waiting') put(e.node, { state: 'waiting', question: e.question, text: e.text });
          else if (e.type === 'failed') e.node && put(e.node, { state: 'failed', error: e.message });
          else {
            ended = true;
            end(e);
          }
        }
      }
      if (!ended) throw new Error('The connection closed before the run finished. Run it again.');
    } catch (err) {
      if (!ctl.signal.aborted) end({ runId: '', status: 'failed', error: (err as Error).message });
    }
  }, []);

  const reset = useCallback(() => {
    abort.current?.abort();
    setRun(EMPTY);
  }, []);
  return { run, go, reset };
}
