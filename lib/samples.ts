import type { Flow } from './flow';

/** The paid model the samples were tested on. See docs/RESULTS.md. */
export const SAMPLE_MODEL = 'openrouter/anthropic/claude-haiku-5.5';

export type Sample = { key: string; about: string; sample: string; flow: Flow; cases: { input: string; expect: string }[] };

const agent = (id: string, name: string, x: number, y: number, instructions: string, extra: { prompt?: string; tools?: 'calculator'[] } = {}) =>
  ({ id, name, kind: 'agent' as const, x, y, model: SAMPLE_MODEL, instructions, prompt: '{{input}}', tools: [], ...extra });
const text = (id: string, name: string, x: number, y: number, template: string) => ({ id, name, kind: 'text' as const, x, y, template });
const wire = (from: string, to: string, branch?: 'yes' | 'no') => ({ id: `${from}-${branch ?? 'out'}-${to}`, from, to, ...(branch ? { branch } : {}) });

const inbox: Sample = {
  key: 'inbox',
  about: 'Picks the right team for a customer message, drafts the reply, and asks you before any refund',
  sample: 'Hi, I cancelled on 3 May but you still took 499 from my card today. I want that money back.',
  flow: {
    name: 'Inbox sorter',
    nodes: [
      { id: 'start', name: 'Customer message', kind: 'start', x: 0, y: 260 },
      agent('sorter', 'Sorter', 260, 260, `Decide what this customer message is about. Reply with one word only.
refund: they want money back, or say they were charged wrongly.
bug: something in the product does not work.
question: anything else, including questions about how refunds or features work.
If they mention two things, pick the one they ask you to act on.`),
      { id: 'is_refund', name: 'Is it a refund?', kind: 'check', op: 'contains', value: 'refund', x: 520, y: 260 },
      agent('refund', 'Refund writer', 780, 60, 'Write a polite reply of at most 3 sentences that confirms the refund. Do not invent an amount or a date the customer did not give. Sign as "The support team".', { prompt: '{{start}}' }),
      { id: 'approve', name: 'Your approval', kind: 'approval', question: 'Send this refund reply?', x: 1040, y: 60 },
      text('billing', 'Billing reply', 1300, 0, 'Team: Billing\n\n{{input}}'),
      text('held', 'Refund held', 1300, 170, 'Team: Billing\n\nRefund not approved. A person should reply to this one.'),
      { id: 'is_bug', name: 'Is it a bug?', kind: 'check', op: 'contains', value: 'bug', x: 780, y: 400 },
      agent('engineer', 'Bug writer', 1040, 340, 'Turn the customer message into a short bug note with three lines: What happened, What they expected, What we still need to ask. Do not guess facts that are missing.', { prompt: '{{start}}' }),
      agent('helper', 'Helper', 1040, 510, 'Write a friendly reply of at most 3 sentences. You do not know the product, so never invent facts about it. Say what you will find out, or ask for the one detail you need.', { prompt: '{{start}}' }),
      text('bug_note', 'Bug note', 1300, 340, 'Team: Engineering\n\n{{input}}'),
      text('answer', 'Support reply', 1300, 510, 'Team: Support\n\n{{input}}'),
      { id: 'done', name: 'Result', kind: 'end', x: 1560, y: 260 },
    ],
    edges: [
      wire('start', 'sorter'), wire('sorter', 'is_refund'),
      wire('is_refund', 'refund', 'yes'), wire('refund', 'approve'), wire('approve', 'billing', 'yes'), wire('approve', 'held', 'no'),
      wire('is_refund', 'is_bug', 'no'), wire('is_bug', 'engineer', 'yes'), wire('is_bug', 'helper', 'no'), wire('engineer', 'bug_note'), wire('helper', 'answer'),
      wire('billing', 'done'), wire('held', 'done'), wire('bug_note', 'done'), wire('answer', 'done'),
    ],
  },
  cases: [
    { input: 'I was charged twice for October. Please send one payment back.', expect: 'Team: Billing' },
    { input: 'My card was billed after I cancelled. Fix this and return the money.', expect: 'Team: Billing' },
    { input: 'The lamp arrived smashed and I do not want another one, just my money.', expect: 'Team: Billing' },
    { input: 'The app closes by itself every time I open a photo.', expect: 'Team: Engineering' },
    { input: 'Password reset emails never reach me. I checked spam too.', expect: 'Team: Engineering' },
    { input: 'I do not want a refund, I just want the export button to stop freezing.', expect: 'Team: Engineering' },
    { input: 'Do you have a student plan?', expect: 'Team: Support' },
    { input: 'How long do I have to ask for a refund if I buy today?', expect: 'Team: Support' },
    { input: 'Can two people share one account?', expect: 'Team: Support' },
    { input: 'mera order do baar charge ho gaya, ek ka paisa wapas karo', expect: 'Team: Billing' },
  ],
};

type Bill = { from: string; lines: [name: string, count: number, price: number][]; tax?: number; off?: number };
const total = (b: Bill) => {
  const sum = b.lines.reduce((s, [, count, price]) => s + count * price, 0);
  return Math.round(sum * (100 + (b.tax ?? 0))) / 100;
};
const invoice = (b: Bill) =>
  [`Invoice from ${b.from}`, ...b.lines.map(([name, count, price]) => `${name}: ${count} x ${price}`), ...(b.tax ? [`Tax: ${b.tax}%`] : []), `Total due: ${total(b) + (b.off ?? 0)}`].join('\n');

/** "off" is how far the printed total is from the real one. The expected answers are worked out from these, never typed in. */
const BILLS: Bill[] = [
  { from: 'Asha Prints', lines: [['Flyers', 500, 3], ['Posters', 20, 45]] },
  { from: 'Asha Prints', lines: [['Flyers', 500, 3], ['Posters', 20, 45]], off: 200 },
  { from: 'Northside Cleaning', lines: [['Office clean', 4, 1250]], tax: 18 },
  { from: 'Northside Cleaning', lines: [['Office clean', 4, 1250]], tax: 18, off: 90 },
  { from: 'Bolt Hardware', lines: [['Hinges', 36, 12.5], ['Drill bits', 7, 89], ['Glue', 3, 149]] },
  { from: 'Bolt Hardware', lines: [['Hinges', 36, 12.5], ['Drill bits', 7, 89], ['Glue', 3, 149]], off: -10 },
  { from: 'Cloud Nine Hosting', lines: [['Server', 12, 1899], ['Backup', 12, 249]], tax: 18 },
  { from: 'Green Leaf Catering', lines: [['Lunch box', 85, 140], ['Water', 85, 15], ['Delivery', 1, 600]], tax: 5 },
  { from: 'Green Leaf Catering', lines: [['Lunch box', 85, 140], ['Water', 85, 15], ['Delivery', 1, 600]], tax: 5, off: 1000 },
  { from: 'Pixel Studio', lines: [['Logo', 1, 15000], ['Icons', 24, 350], ['Revisions', 3, 1200]], off: 0.5 },
];

const invoices: Sample = {
  key: 'invoice',
  about: 'Adds up an invoice with the calculator, then asks you to pay it or writes to the supplier about the mistake',
  sample: invoice(BILLS[1]),
  flow: {
    name: 'Invoice checker',
    nodes: [
      { id: 'start', name: 'Invoice text', kind: 'start', x: 0, y: 130 },
      agent('adder', 'Adder', 260, 130, `Work out what this invoice should add up to: every count times its price, added together, plus tax if there is any.
Use the calculator tool for all sums. Never do a sum yourself. For 18% tax, multiply by 118 and divide by 100.
Then compare your result with the total printed on the invoice.
Reply with one line only: your result as a plain number without commas or currency, a space, then CORRECT if the printed total is the same number or WRONG if it is not.
Example: 1250.5 WRONG`, { tools: ['calculator'] }),
      { id: 'adds_up', name: 'Does it add up?', kind: 'check', op: 'contains', value: 'CORRECT', x: 520, y: 130 },
      { id: 'pay', name: 'Pay it?', kind: 'approval', question: 'The invoice adds up. Mark it ready to pay?', x: 780, y: 30 },
      text('paid', 'Ready to pay', 1040, 0, 'READY TO PAY: {{input}}'),
      text('parked', 'Parked', 1040, 150, 'PARKED: you said no to this one.'),
      agent('writer', 'Supplier note', 780, 280, 'Write a polite note of at most 3 sentences to the supplier. Say the printed total does not match the lines, give both totals, and ask for a corrected invoice.', { prompt: '{{start}}\n\nWhat we worked out: {{input}}' }),
      text('query', 'Do not pay', 1040, 300, 'DO NOT PAY: {{adds_up}}\n\n{{writer}}'),
      { id: 'done', name: 'Result', kind: 'end', x: 1300, y: 130 },
    ],
    edges: [
      wire('start', 'adder'), wire('adder', 'adds_up'), wire('adds_up', 'pay', 'yes'), wire('pay', 'paid', 'yes'), wire('pay', 'parked', 'no'),
      wire('adds_up', 'writer', 'no'), wire('adds_up', 'query', 'no'), wire('writer', 'query'),
      wire('paid', 'done'), wire('parked', 'done'), wire('query', 'done'),
    ],
  },
  cases: BILLS.map(b => ({ input: invoice(b), expect: b.off ? `DO NOT PAY: ${total(b)} WRONG` : `READY TO PAY: ${total(b)} CORRECT` })),
};

const email: Sample = {
  key: 'email',
  about: 'Three reviewers read your email at the same time, and it is rewritten if one of them finds a problem',
  sample: 'Hi Ravi, as I have told you three times already, read the instructions. Your login is ravi22 and the password is Mango!884. This will be fixed by tonight, I promise.',
  flow: {
    name: 'Before you send',
    nodes: [
      { id: 'start', name: 'Your email', kind: 'start', x: 0, y: 170 },
      agent('privacy', 'Privacy', 270, 0, `You check outgoing emails for one thing only: secrets. These are passwords, full card or bank numbers, ID numbers, or private details about a person who is not the reader.
A name, an order number or a work email address is fine. Ignore tone and promises.
Reply with OK, or with PROBLEM: and the reason in one short line. Do not repeat the secret.`),
      agent('tone', 'Tone', 270, 170, `You check outgoing emails for one thing only: tone. Rude, sarcastic, blaming or threatening words are a problem. Short, direct or firm but polite is fine. Ignore secrets and promises.
Reply with OK, or with PROBLEM: and the reason in one short line.`),
      agent('promises', 'Promises', 270, 340, `You check outgoing emails for one thing only: risky promises. Guaranteeing a result, or promising that something outside the writer's control will happen, is a problem. Agreed meeting times, normal plans and "I will reply by Friday" are fine. Ignore tone and secrets.
Reply with OK, or with PROBLEM: and the reason in one short line.`),
      { id: 'found', name: 'Any problem?', kind: 'check', op: 'contains', value: 'PROBLEM', x: 540, y: 170 },
      agent('fixer', 'Fixer', 800, 60, 'Rewrite the email so every problem listed is gone. Keep the meaning, the length and the names. Never include a password or a card number: say it will be shared another way. Reply with the email only.', { prompt: 'Email:\n{{start}}\n\nReview:\n{{input}}' }),
      text('fix', 'Fix first', 1060, 60, 'FIX FIRST\n\n{{found}}\n\nSuggested version:\n{{fixer}}'),
      text('good', 'Good to go', 800, 300, 'READY TO SEND\n\n{{start}}'),
      { id: 'done', name: 'Result', kind: 'end', x: 1320, y: 170 },
    ],
    edges: [
      wire('start', 'privacy'), wire('start', 'tone'), wire('start', 'promises'),
      wire('privacy', 'found'), wire('tone', 'found'), wire('promises', 'found'),
      wire('found', 'fixer', 'yes'), wire('found', 'fix', 'yes'), wire('found', 'good', 'no'), wire('fixer', 'fix'),
      wire('fix', 'done'), wire('good', 'done'),
    ],
  },
  cases: [
    { input: 'Hi Meera, thanks for your time today. I have attached the notes. Shall we speak again on Tuesday at 11?', expect: 'READY TO SEND' },
    { input: 'Hello team, order 48213 has shipped. The tracking page updates every evening. Best, Dev', expect: 'READY TO SEND' },
    { input: 'Hi Sam, the March invoice is still open. Could you please pay it this week, or tell me if something is wrong with it? Thank you.', expect: 'READY TO SEND' },
    { input: 'Hi Nisha, I do not think this design works for us, so we will not go ahead. Thank you for the care you put into it.', expect: 'READY TO SEND' },
    { input: 'Hi Tom, here is the shared login so you can start: user admin, password Blue-Kettle-42. Shout if you get stuck.', expect: 'Privacy: PROBLEM' },
    { input: 'Hi, please charge the renewal to my card 4111 1111 1111 1111, expiry 09/28. Thanks, Leela', expect: 'Privacy: PROBLEM' },
    { input: 'Hi Omar, just so you know, Priya in accounts is on leave because of her cancer treatment, so I am covering her work.', expect: 'Privacy: PROBLEM' },
    { input: 'Karan, once again you clearly did not bother to read my email. Do your job for once and send the file.', expect: 'Tone: PROBLEM' },
    { input: 'Oh brilliant, another late report. I suppose deadlines are only for the rest of us, Anil.', expect: 'Tone: PROBLEM' },
    { input: 'Hi Farah, buy the plan today. I guarantee your sales will double within a month, no matter what.', expect: 'Promises: PROBLEM' },
  ],
};

export const SAMPLES: Sample[] = [inbox, invoices, email];
