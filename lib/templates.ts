import { layout, type Flow } from './flow';

const agent = (id: string, name: string, x: number, y: number, instructions: string, extra = {}) =>
  ({ id, name, kind: 'agent' as const, x, y, model: 'demo', instructions, prompt: '{{input}}', tools: [] as never[], ...extra });

const EXAMPLES: { key: string; about: string; sample: string; flow: Flow }[] = [
  {
    key: 'support',
    about: 'Sorts a message, drafts a reply, and asks you before a refund goes out',
    sample: 'I was charged twice for my October plan. Please refund one payment.',
    flow: {
      name: 'Support desk',
      nodes: [
        { id: 'start', name: 'Customer message', kind: 'start', x: 0, y: 150 },
        agent('sorter', 'Sorter', 250, 150, 'Read the customer message and reply with one of: billing, bug, other. Reply with that word only.'),
        { id: 'is_billing', name: 'Is it billing?', kind: 'check', op: 'contains', value: 'billing', x: 500, y: 150 },
        agent('refund', 'Refund writer', 750, 30, 'Write a short, polite reply that confirms the refund request and says when the money will arrive.', { prompt: '{{start}}' }),
        agent('helper', 'Helper', 750, 290, 'Write a short, helpful reply. Ask for one missing detail if you need it.', { prompt: '{{start}}' }),
        { id: 'approve', name: 'Your approval', kind: 'approval', question: 'Send this refund reply?', x: 1000, y: 30 },
        { id: 'held', name: 'Held reply', kind: 'text', template: 'Thanks for writing in. A teammate will check this and reply today.', x: 1250, y: 170 },
        { id: 'done', name: 'Reply', kind: 'end', x: 1500, y: 90 },
      ],
      edges: [
        { id: 'e1', from: 'start', to: 'sorter' },
        { id: 'e2', from: 'sorter', to: 'is_billing' },
        { id: 'e3', from: 'is_billing', to: 'refund', branch: 'yes' },
        { id: 'e4', from: 'is_billing', to: 'helper', branch: 'no' },
        { id: 'e5', from: 'refund', to: 'approve' },
        { id: 'e6', from: 'approve', to: 'done', branch: 'yes' },
        { id: 'e7', from: 'approve', to: 'held', branch: 'no' },
        { id: 'e8', from: 'held', to: 'done' },
        { id: 'e9', from: 'helper', to: 'done' },
      ],
    },
  },
  {
    key: 'panel',
    about: 'Three agents judge an idea at the same time, then one writes the verdict',
    sample: 'An app that turns WhatsApp voice notes into to-do lists',
    flow: {
      name: 'Idea panel',
      nodes: [
        { id: 'start', name: 'Your idea', kind: 'start', x: 0, y: 160 },
        agent('customer', 'Customer', 270, 0, 'You are a busy customer. Say in 3 lines whether you would pay for this and why.'),
        agent('engineer', 'Engineer', 270, 160, 'You are a senior engineer. Name the hardest part to build and a simpler first version, in 3 lines.'),
        agent('investor', 'Investor', 270, 320, 'You are a sceptical investor. Give the strongest reason this fails, in 3 lines.'),
        agent('judge', 'Judge', 560, 160, 'Read the three views. Give a verdict (build, change or drop) and the first step for this week.'),
        { id: 'done', name: 'Verdict', kind: 'end', x: 830, y: 160 },
      ],
      edges: [
        { id: 'e1', from: 'start', to: 'customer' },
        { id: 'e2', from: 'start', to: 'engineer' },
        { id: 'e3', from: 'start', to: 'investor' },
        { id: 'e4', from: 'customer', to: 'judge' },
        { id: 'e5', from: 'engineer', to: 'judge' },
        { id: 'e6', from: 'investor', to: 'judge' },
        { id: 'e7', from: 'judge', to: 'done' },
      ],
    },
  },
  {
    key: 'quote',
    about: 'An agent with a calculator works out a price and puts it in a quote',
    sample: '14 * 850 + 1200',
    flow: {
      name: 'Quote maker',
      nodes: [
        { id: 'start', name: 'Order', kind: 'start', x: 0, y: 100 },
        agent('pricer', 'Pricer', 260, 100, 'Work out the total with the calculator tool. Never do the sum yourself.', { tools: ['calculator'] }),
        { id: 'quote', name: 'Quote', kind: 'text', template: 'Order: {{start}}\nTotal: {{pricer}}\nValid for 7 days.', x: 530, y: 100 },
        { id: 'done', name: 'Result', kind: 'end', x: 800, y: 100 },
      ],
      edges: [
        { id: 'e1', from: 'start', to: 'pricer' },
        { id: 'e2', from: 'pricer', to: 'quote' },
        { id: 'e3', from: 'quote', to: 'done' },
      ],
    },
  },
];

export const TEMPLATES = EXAMPLES.map(t => ({ ...t, flow: layout(t.flow) }));

/** What the demo model says for the agents above, so that the examples make sense without a key. Found by the start of their instructions. */
export const PREPARED: [string, string][] = [
  ['Write a short, polite reply that confirms the refund', 'Thank you for telling us, and sorry about that. We have your refund request, and the money should reach you within 5 working days.'],
  ['Write a short, helpful reply. Ask for one missing detail', 'Thank you for writing in. Could you tell us a little more, so that we can help you quickly?'],
  ['You are a busy customer', 'I would try it if it saves me time every day. Show me that it works in the first minute, or I will forget it.'],
  ['You are a senior engineer', 'The hardest part is getting it right every time. Start with one simple case and leave the rest for later.'],
  ['You are a sceptical investor', 'People like the idea but may not pay for it. A bigger company could add the same thing for free.'],
  ['Read the three views', 'Verdict: change. This week, build only the simplest version and show it to five people who have the problem.'],
];

/** The demo model cannot write flows, so "Describe a job" opens the example that is closest. */
export function closest(description: string): { flow: Flow; sample: string; note: string } {
  const key = /idea|opinion|review|compare|judge|debate/i.test(description) ? 'panel' : /price|quote|cost|invoice|total/i.test(description) ? 'quote' : 'support';
  const { flow, sample } = TEMPLATES.find(t => t.key === key)!;
  return { flow, sample, note: 'The demo model cannot write flows, so this is the closest example. Pick a real model under "Drafted by" and add a key to get your own.' };
}
