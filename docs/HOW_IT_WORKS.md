# How Stitchboard works

Stitchboard lets you draw a small team of AI agents, run it, test it and put it online. This page explains what happens behind the drawing. You do not need to know the code to read it.

## The idea

A flow is a set of blocks joined by wires. Text goes in at Start, moves along the wires, and comes out at End. There are six kinds of block:

| Block | What it does with the text |
|---|---|
| Start | Holds the first message |
| Agent | Sends the text to an AI model with your instructions, and passes on the answer |
| Check | Looks for a word in the text, then sends the same text down Yes or No |
| Approval | Stops and asks a person, then goes down Yes or No |
| Text | Fills in a template, with no AI |
| End | Hands back the result |

## What happens when you press Run

1. **The drawing is checked.** There must be one Start, at least one End, no loops and no loose blocks. If something is wrong you see a sentence that names the block.
2. **Blocks are put in columns.** A block goes one column after the last block it waits for. Blocks in the same column do not need each other, so they run at the same time. That is why three reviewers take about as long as the slowest one, not three times as long.
3. **The drawing becomes a Mastra workflow.** Mastra is the open source library that runs the steps. Each block becomes one step, and each column becomes one group.
4. **Each block collects its input.** It looks at the blocks wired into it and takes the text of every one that ran and whose Yes or No matches the wire. With one input it gets that text. With several it gets all of them, each under the name of its block.
5. **Blocks nobody chose are skipped.** If no wire into a block is active, it does nothing, and so does everything that depends only on it.
6. **You see it live.** The server sends one line for each thing that happens: started, finished, waiting or failed. The page colours the blocks from those lines.

## How an approval can wait for days

When a run reaches an approval, Mastra saves the whole run in the database and stops. Nothing keeps running. When you answer, the run is loaded again and goes on from that block. It works after a restart too, because everything is in the database and not in memory.

If two approvals are waiting at once, they are asked one at a time.

## How an agent uses a tool

An agent can be given a calculator, a web page reader and a clock. The model does not run them. It asks for a tool, our code runs it, and the result goes back to the model, which then writes its answer. It gets five steps to do this.

- The calculator is a small parser written for this project. It understands numbers, brackets and `+ - * / %`, and nothing else, so a message cannot make it run code.
- The page reader opens public https pages only. It looks up the address first, refuses private ones, and then connects to exactly the address it checked.

## How "Describe a job" works

You write a sentence. A model answers with a list of blocks and wires in a fixed shape. Then our code, not the model, decides if the flow is good:

- Small slips are repaired, such as a block called `Cover-Note` in one place and `cover_note` in another.
- Real mistakes are sent back to the model with the reason. Examples are a check that looks for a whole sentence, an approval with no No wire, or a block that leads nowhere. It gets three tries.
- Every agent after the first step also gets the first message. Without that, an agent behind a check would only see the one word that was checked.

## What the demo model does

The demo model lets you try everything without a key. It is not AI, only a few rules in our code:

- The agents of the examples have an answer written beforehand.
- An agent that must pick a word from a list, such as "answer with one word: order or other", gets the word that appears in the message. A few common words are also recognised by their signs, so "can I get 12 croissants" counts as an order.
- A sum goes to the calculator, and the number that comes back is real.
- Any other agent says that a real model would write this part, and shows its instructions and the message.

## What an agent gets to read

By default an agent reads what the block before it said. Behind a check that is often a single word, such as `COMPLAINT`, which is no use for writing a reply. So a new agent that is not first also gets the first message, and the page warns you if you take it out.

The box called "Message to the agent" holds the exact text it gets. `{{start}}` is the first message and `{{input}}` is what came from the block before.

## Where your drawing is kept

The browser saves the drawing as you work, on your computer only. When you open another flow, the one you worked on goes to the list "Your flows", with its tests. If you clear the browser's data for this site, they are gone.

A question that waits for your answer is remembered in the browser too, so it is still there after a reload.

## How publishing works

Publishing saves a copy of the flow and gives you an address and a secret key that starts with `sb_`. Only a hash of the key is saved, so the key can be checked but never read back. Later changes on the canvas do not touch the published copy.

A run that stops for approval answers with `waiting`, the question and the text to judge. You send back yes or no with the run id. A run id from one flow does not work on another flow.

## How the OpenClaw plugin works

[OpenClaw](https://openclaw.ai) is an agent you run yourself. The plugin gives it three tools: list the flows, run a flow, and answer a waiting approval.

The third one needs care, because a model could claim that you agreed. So a yes takes two steps. The agent asks you in the chat. Then OpenClaw itself, outside the model's control, shows you a prompt, and the yes only leaves if you allow it. A no goes straight through, because it stops things and does not start them.

A real conversation, recorded inside Docker, is in [OPENCLAW_TEST.md](OPENCLAW_TEST.md).

## Where your model key goes

You paste the key into the page. It stays in that tab, travels with each run in a header, is used for the call to the model, and is then forgotten. It is not saved in the browser or in the database. If you run the app only for yourself, you can put the key in `.env` and set `ALLOW_SERVER_KEYS=1`.

## What is different on the public site

The public site is the same app with a stricter setting.

- **No key needed.** Agents start on the demo model, which follows fixed rules and is not AI. You can paste your own key for real answers. The site has no key of its own.
- **Two things are off:** publishing flows, and the tool that reads web pages. Both would let a stranger make the server do work for them. The server refuses them too, not only the page.
- **Two runs each.** One visitor can do 2 runs in 24 hours, and the whole site 60. A set of tests or a drafted flow counts as one run. The check and the count are one step in the database, so sending many runs at the same moment does not get around it. A mistake that can be seen beforehand, such as a missing key, does not use up a run.
- **Floods stop at the door.** Vercel's firewall turns away a network that sends more than 100 requests in 10 minutes, and those requests never reach our code. One visit is about 10. The page itself is a ready-made file, so opening it starts no server.
- **No other website can use it.** A foreign page could otherwise make its own visitors spend their runs here.
- **Your address is not saved.** To count your runs, the site turns your network address into a code with a secret, and keeps only the code for a day.
- **Runs do not stay.** A waiting run can be answered for 24 hours. After that it is refused, and a timer that goes off every hour erases it. The database company keeps its own backup for one more day.
- **Nothing works for long.** A request is stopped after 60 seconds.
- **Text cannot grow without end.** A text block can repeat its input, so a few in a row could fill the memory. A block stops at 20,000 characters.

## How the sample flows are tested

There are three ready-made flows with ten tests each. A test is a message and a piece of text the answer must contain, such as `Team: Billing` or `DO NOT PAY`. For the invoices, the right totals are worked out by code from the invoice lines.

`npm run samples` runs every test several times on a real model and writes [RESULTS.md](RESULTS.md) and [results.json](results.json). No number there is typed by a person.

## What it does not do

- **No accounts.** The public site limits what one visitor can use, but it cannot tell two people in the same office apart.
- **A check looks for a word. It does not understand meaning.** Put an agent before it that answers with one word.
- **No list of published flows.** A published copy cannot be listed or switched off from the page yet.
- **No loops.** A flow runs from left to right once.
- **Agents only write text.** They cannot send an email or change anything outside the app.
- **Tests check the decision, not the writing.** A test can tell that a message went to Billing. It cannot tell that the reply is kind.
- **Models are not exact.** The same message can give a different answer on another day, which is why each test runs more than once.
