import {
  convertToModelMessages,
  createSummaryMessage,
  createUIMessageStream,
  extractSummary,
  generateText,
  isStepCount,
  splitMessages,
  streamText,
  tokenUsage,
  toUIMessageStream,
  validateModelMessages,
  validateUIMessages,
  type ModelMessage,
  type TokenUsageSnapshot,
  type UIMessage,
} from 'ai';
import { z } from 'zod';
import {
  chatModel,
  COMPACTION_THRESHOLD,
  earlierMessages,
  printPrompts,
  printStored,
  summaryModel,
  tools,
  userMessage,
} from './shared.ts';

const compactionSchema = z.object({
  summary: z.string(),
  firstKeptMessageId: z.string(),
});

type ChatMessage = UIMessage<
  unknown,
  { compaction: z.infer<typeof compactionSchema> }
>;

// Model messages have no ID, so each one carries the ID of its UI message.
// prepareStep needs it to say where the kept messages start.
type TaggedModelMessage = ModelMessage & { uiMessageId?: string };

async function toModelInput(
  messages: ChatMessage[],
): Promise<TaggedModelMessage[]> {
  const compaction = messages
    .flatMap(message => message.parts)
    .findLast(part => part.type === 'data-compaction')?.data;
  const firstKeptIndex = messages.findIndex(
    message => message.id === compaction?.firstKeptMessageId,
  );
  const isCompacted = compaction !== undefined && firstKeptIndex !== -1;

  const input: TaggedModelMessage[] = isCompacted
    ? [createSummaryMessage(compaction.summary)]
    : [];
  for (const message of isCompacted
    ? messages.slice(firstKeptIndex)
    : messages) {
    for (const modelMessage of await convertToModelMessages([message])) {
      input.push({ ...modelMessage, uiMessageId: message.id });
    }
  }
  return input;
}

// Stands in for the database.
let storedMessages = JSON.stringify(earlierMessages);
let storedUsage: string | undefined;

async function runTurn(newMessage: UIMessage) {
  const messages = await validateUIMessages<ChatMessage>({
    messages: [...JSON.parse(storedMessages), newMessage],
    dataSchemas: { compaction: compactionSchema },
  });
  const modelInput = await toModelInput(messages);
  const usage = tokenUsage({
    snapshot: storedUsage
      ? (JSON.parse(storedUsage) as TokenUsageSnapshot)
      : undefined,
  });

  const stream = createUIMessageStream<ChatMessage>({
    originalMessages: messages,
    generateId: () => `assistant-for-${newMessage.id}`,
    // This has to be the onEnd of createUIMessageStream. The onEnd of
    // toUIMessageStream does not see parts that are written with the writer.
    onEnd: ({ messages }) => {
      storedMessages = JSON.stringify(messages);
    },
    execute: ({ writer }) => {
      const result = streamText({
        model: chatModel,
        tools,
        stopWhen: isStepCount(5),
        messages: modelInput,
        onStepEnd: usage.onStepEnd,
        prepareStep: async ({ messages }) => {
          if ((usage.last?.inputTokens ?? 0) < COMPACTION_THRESHOLD) return;

          const split = splitMessages<TaggedModelMessage>({
            messages,
            keepRecentExchanges: 4,
            keepCurrentTurn: true,
          });
          const firstKeptMessageId = split.recent[0]?.uiMessageId;
          if (firstKeptMessageId === undefined) return;

          // One UI message can become several model messages. Keep all of them,
          // because the stored position can only point to a whole UI message.
          const isKept = (message: TaggedModelMessage) =>
            message.uiMessageId === firstKeptMessageId;
          const older = split.older.filter(message => !isKept(message));
          const recent = [...split.older.filter(isKept), ...split.recent];

          const { summary: previousSummary, messages: toSummarize } =
            extractSummary(older);
          if (toSummarize.length === 0) return;

          const { text: summary } = await generateText({
            model: summaryModel,
            instructions: 'Summarize the conversation concisely.',
            messages: [
              ...(previousSummary ? [previousSummary] : []),
              ...toSummarize,
              { role: 'user', content: 'Update the conversation summary.' },
            ],
          });

          const checked = validateModelMessages<TaggedModelMessage>({
            messages: [
              ...split.system,
              ...split.custom,
              createSummaryMessage(summary),
              ...recent,
            ],
            previousMessages: messages,
          });
          if (!checked.valid) {
            throw new Error(checked.issues.map(i => i.message).join('; '));
          }

          writer.write({
            type: 'data-compaction',
            data: { summary, firstKeptMessageId },
          });
          return { messages: checked.messages };
        },
      });
      writer.merge(
        toUIMessageStream<typeof tools, ChatMessage>({ stream: result.stream }),
      );
    },
  });

  for await (const _chunk of stream);
  storedUsage = JSON.stringify(usage.toJSON());
}

await runTurn(userMessage('user-5', 'Question 5.'));
const turn1Calls = chatModel.doStreamCalls.length;
const turn1Summaries = summaryModel.doGenerateCalls.length;
printPrompts(1, chatModel.doStreamCalls);
printStored(JSON.parse(storedMessages));

await runTurn(userMessage('user-6', 'Question 6.'));
printPrompts(2, chatModel.doStreamCalls.slice(turn1Calls));

console.log('\nSummary calls');
console.log('  turn 1:', turn1Summaries);
console.log('  turn 2:', summaryModel.doGenerateCalls.length - turn1Summaries);
