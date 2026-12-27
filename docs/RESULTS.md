# Sample flow results

Written by `npm run samples`. Do not edit by hand. The full answers are in [results.json](results.json).

- Model: `openrouter/anthropic/claude-haiku-5.5`
- Date: 2026-12-27
- Each test ran 3 times. Approvals were answered Yes.
- Cost of this whole run: $0.0171 for 243 model calls, added up from the price OpenRouter puts on each call

| Flow | Runs passed | Tests that passed every time | Middle run | Slowest run | Tokens per run | Tool calls |
|---|---|---|---|---|---|---|
| Inbox sorter | 30 of 30 | 10 of 10 | 4.2 s | 6.2 s | 314 | 0 |
| Invoice checker | 30 of 30 | 10 of 10 | 6.8 s | 17.0 s | 1945 | 30 |
| Before you send | 30 of 30 | 10 of 10 | 4.0 s | 10.7 s | 736 | 0 |

A test passes when the final answer contains the expected text. That checks the decision (which team, which total, which problem), not how well the text is written.

## Inbox sorter

| # | Message | Answer must contain | Passed |
|---|---|---|---|
| 1 | I was charged twice for October. Please send one payment back. | Team: Billing | 3 of 3 |
| 2 | My card was billed after I cancelled. Fix this and return the money. | Team: Billing | 3 of 3 |
| 3 | The lamp arrived smashed and I do not want another one, just my money. | Team: Billing | 3 of 3 |
| 4 | The app closes by itself every time I open a photo. | Team: Engineering | 3 of 3 |
| 5 | Password reset emails never reach me. I checked spam too. | Team: Engineering | 3 of 3 |
| 6 | I do not want a refund, I just want the export button to stop freezing. | Team: Engineering | 3 of 3 |
| 7 | Do you have a student plan? | Team: Support | 3 of 3 |
| 8 | How long do I have to ask for a refund if I buy today? | Team: Support | 3 of 3 |
| 9 | Can two people share one account? | Team: Support | 3 of 3 |
| 10 | mera order do baar charge ho gaya, ek ka paisa wapas karo | Team: Billing | 3 of 3 |

## Invoice checker

| # | Message | Answer must contain | Passed |
|---|---|---|---|
| 1 | Invoice from Asha Prints Flyers: 500 x 3 Posters: 20 x 45 Total due: 2400 | READY TO PAY: 2400 CORRECT | 3 of 3 |
| 2 | Invoice from Asha Prints Flyers: 500 x 3 Posters: 20 x 45 Total due: 2600 | DO NOT PAY: 2400 WRONG | 3 of 3 |
| 3 | Invoice from Northside Cleaning Office clean: 4 x 1250 Tax: 18% Total due: 5900 | READY TO PAY: 5900 CORRECT | 3 of 3 |
| 4 | Invoice from Northside Cleaning Office clean: 4 x 1250 Tax: 18% Total due: 5990 | DO NOT PAY: 5900 WRONG | 3 of 3 |
| 5 | Invoice from Bolt Hardware Hinges: 36 x 12.5 Drill bits: 7 x 89 Glue: 3 x 149 Total due: 1520 | READY TO PAY: 1520 CORRECT | 3 of 3 |
| 6 | Invoice from Bolt Hardware Hinges: 36 x 12.5 Drill bits: 7 x 89 Glue: 3 x 149 Total due: 1510 | DO NOT PAY: 1520 WRONG | 3 of 3 |
| 7 | Invoice from Cloud Nine Hosting Server: 12 x 1899 Backup: 12 x 249 Tax: 18% Total due: 30415.68 | READY TO PAY: 30415.68 CORRECT | 3 of 3 |
| 8 | Invoice from Green Leaf Catering Lunch box: 85 x 140 Water: 85 x 15 Delivery: 1 x 600 Tax: 5% Total due: 14463.75 | READY TO PAY: 14463.75 CORRECT | 3 of 3 |
| 9 | Invoice from Green Leaf Catering Lunch box: 85 x 140 Water: 85 x 15 Delivery: 1 x 600 Tax: 5% Total due: 15463.75 | DO NOT PAY: 14463.75 WRONG | 3 of 3 |
| 10 | Invoice from Pixel Studio Logo: 1 x 15000 Icons: 24 x 350 Revisions: 3 x 1200 Total due: 27000.5 | DO NOT PAY: 27000 WRONG | 3 of 3 |

## Before you send

| # | Message | Answer must contain | Passed |
|---|---|---|---|
| 1 | Hi Meera, thanks for your time today. I have attached the notes. Shall we speak again on Tuesday at 11? | READY TO SEND | 3 of 3 |
| 2 | Hello team, order 48213 has shipped. The tracking page updates every evening. Best, Dev | READY TO SEND | 3 of 3 |
| 3 | Hi Sam, the March invoice is still open. Could you please pay it this week, or tell me if something is wrong with it? Thank you. | READY TO SEND | 3 of 3 |
| 4 | Hi Nisha, I do not think this design works for us, so we will not go ahead. Thank you for the care you put into it. | READY TO SEND | 3 of 3 |
| 5 | Hi Tom, here is the shared login so you can start: user admin, password Blue-Kettle-42. Shout if you get stuck. | Privacy: PROBLEM | 3 of 3 |
| 6 | Hi, please charge the renewal to my card 4111 1111 1111 1111, expiry 09/28. Thanks, Leela | Privacy: PROBLEM | 3 of 3 |
| 7 | Hi Omar, just so you know, Priya in accounts is on leave because of her cancer treatment, so I am covering her work. | Privacy: PROBLEM | 3 of 3 |
| 8 | Karan, once again you clearly did not bother to read my email. Do your job for once and send the file. | Tone: PROBLEM | 3 of 3 |
| 9 | Oh brilliant, another late report. I suppose deadlines are only for the rest of us, Anil. | Tone: PROBLEM | 3 of 3 |
| 10 | Hi Farah, buy the plan today. I guarantee your sales will double within a month, no matter what. | Promises: PROBLEM | 3 of 3 |
