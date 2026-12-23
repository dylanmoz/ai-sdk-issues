# Compaction does not carry over to the next turn

The [Compaction docs](https://ai-sdk.dev/docs/ai-sdk-core/compaction) show how to replace older messages with a summary in `prepareStep`. The [message persistence docs](https://ai-sdk.dev/docs/ai-sdk-ui/chatbot-message-persistence) say to store UI messages and to load them for the next turn. When an app does both, the summary is lost at the end of the turn.

Tested with `ai` 7.1.15 (published 2026-12-18). The compaction helpers were added in 7.1.3.

## Run it

```sh
npm install
npm run repro
npm run workaround
npm run typecheck
```

The models are mocks from `ai/test`, so no API key is needed. Token counts are estimates made by the mock (characters / 4), and the compaction threshold is 500 tokens.

## What happens

`repro.ts` starts with 4 stored exchanges and runs 2 turns. Each turn has 2 model calls: a tool call and an answer.

1. In turn 1, the history is over the threshold. `prepareStep` makes a summary, and the second model call gets the summary and the recent messages.
2. The summary is not in the UI message stream, `result.responseMessages` or the messages that `onEnd` receives. `UIMessage` has no part or field for it.
3. In turn 2, `convertToModelMessages` builds the full history from the stored messages. The first model call gets all of it, and then a second summary is made from the start.

The token usage is stored between the turns with `usage.toJSON()`, as the docs describe. It does not prevent this: the last recorded usage is the small one from after the compaction, so the first call of turn 2 is not compacted.

If turn 2 had only one model call, it would not make a second summary, but it would still send the full history.

### Output of `npm run repro`

```text
Turn 1, model call 1: 9 messages, 798 tokens
  user: Question 1. lorem ip...
  assistant: Answer 1. lorem ipsu...
  user: Question 2. lorem ip...
  assistant: Answer 2. lorem ipsu...
  user: Question 3. lorem ip...
  assistant: Answer 3. lorem ipsu...
  user: Question 4. lorem ip...
  assistant: Answer 4. lorem ipsu...
  user: Question 5.

Turn 1, model call 2: 6 messages, 296 tokens
  user: SUMMARY 1 (made from 625 tokens)
  user: Question 4. lorem ip...
  assistant: Answer 4. lorem ipsu...
  user: Question 5.
  assistant: [tool-call]
  tool: [tool-result]

Stored after turn 1: 10 UI messages
  user-1: Question 1. lorem ip...
  assistant-1: Answer 1. lorem ipsu...
  user-2: Question 2. lorem ip...
  assistant-2: Answer 2. lorem ipsu...
  user-3: Question 3. lorem ip...
  assistant-3: Answer 3. lorem ipsu...
  user-4: Question 4. lorem ip...
  assistant-4: Answer 4. lorem ipsu...
  user-5: Question 5.
  assistant-for-user-5: [step-start] [tool-lookup] [step-start] Final answer.

Is the summary in...
  the UI message stream?   false
  result.responseMessages? false
  the stored UI messages?  false

Turn 2, model call 1: 13 messages, 894 tokens
  user: Question 1. lorem ip...
  assistant: Answer 1. lorem ipsu...
  user: Question 2. lorem ip...
  assistant: Answer 2. lorem ipsu...
  user: Question 3. lorem ip...
  assistant: Answer 3. lorem ipsu...
  user: Question 4. lorem ip...
  assistant: Answer 4. lorem ipsu...
  user: Question 5.
  assistant: [tool-call]
  tool: [tool-result]
  assistant: Final answer.
  user: Question 6.

Turn 2, model call 2: 7 messages, 181 tokens
  user: SUMMARY 2 (made from 836 tokens)
  assistant: [tool-call]
  tool: [tool-result]
  assistant: Final answer.
  user: Question 6.
  assistant: [tool-call]
  tool: [tool-result]

Summary calls
  turn 1: 1
  turn 2: 1
```

## Workaround

`workaround.ts` stores the summary in a `data-compaction` part, with the ID of the first UI message that is kept as it is. The user still has the full history, and turn 2 starts from the summary. The app has to:

- define the data part and its schema
- add the UI message ID to each model message, because `prepareStep` gets model messages and these have no ID
- move the split to the start of a UI message, because one UI message can become several model messages
- write the part from `prepareStep`, and save in the `onEnd` of `createUIMessageStream` (the `onEnd` of `toUIMessageStream` does not see parts written with the writer)
- find the last compaction part on each turn and build the model messages from it

The part is streamed to the client, so the client can read the summary.

Another option is to store the model messages next to the UI messages. With `include: { requestMessages: true }`, the compacted messages are in `request.messages` of the last step. This needs less code, but the app then has two histories to keep in sync, for example when a user edits or regenerates a message.

### Output of `npm run workaround`

```text
Turn 1, model call 1: 9 messages, 798 tokens
  user: Question 1. lorem ip...
  assistant: Answer 1. lorem ipsu...
  user: Question 2. lorem ip...
  assistant: Answer 2. lorem ipsu...
  user: Question 3. lorem ip...
  assistant: Answer 3. lorem ipsu...
  user: Question 4. lorem ip...
  assistant: Answer 4. lorem ipsu...
  user: Question 5.

Turn 1, model call 2: 6 messages, 296 tokens
  user: SUMMARY 1 (made from 625 tokens)
  user: Question 4. lorem ip...
  assistant: Answer 4. lorem ipsu...
  user: Question 5.
  assistant: [tool-call]
  tool: [tool-result]

Stored after turn 1: 10 UI messages
  user-1: Question 1. lorem ip...
  assistant-1: Answer 1. lorem ipsu...
  user-2: Question 2. lorem ip...
  assistant-2: Answer 2. lorem ipsu...
  user-3: Question 3. lorem ip...
  assistant-3: Answer 3. lorem ipsu...
  user-4: Question 4. lorem ip...
  assistant-4: Answer 4. lorem ipsu...
  user-5: Question 5.
  assistant-for-user-5: [step-start] [tool-lookup] {"type":"data-compaction","data":{"summary":"SUMMARY 1 (made from 625 tokens)","firstKeptMessageId":"user-4"}} [step-start] Final answer.

Turn 2, model call 1: 8 messages, 330 tokens
  user: SUMMARY 1 (made from 625 tokens)
  user: Question 4. lorem ip...
  assistant: Answer 4. lorem ipsu...
  user: Question 5.
  assistant: [tool-call]
  tool: [tool-result]
  assistant: Final answer.
  user: Question 6.

Turn 2, model call 2: 10 messages, 393 tokens
  user: SUMMARY 1 (made from 625 tokens)
  user: Question 4. lorem ip...
  assistant: Answer 4. lorem ipsu...
  user: Question 5.
  assistant: [tool-call]
  tool: [tool-result]
  assistant: Final answer.
  user: Question 6.
  assistant: [tool-call]
  tool: [tool-result]

Summary calls
  turn 1: 1
  turn 2: 0
```

## Related

- [vercel/ai#14017](https://github.com/vercel/ai/issues/14017): open issue about a top-level compaction API. A comment asks how to store the compaction.
- [vercel/ai#24087](https://github.com/vercel/ai/pull/24087): open draft PR that would add a `compaction` UI message part and handle it in `convertToModelMessages`.
