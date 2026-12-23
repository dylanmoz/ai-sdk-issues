import {
  convertToModelMessages,
  createSummaryMessage,
  extractSummary,
  generateText,
  isStepCount,
  splitMessages,
  streamText,
  tokenUsage,
  toUIMessageStream,
  validateModelMessages,
  validateUIMessages,
  type TokenUsageSnapshot,
  type UIMessage,
} from 'ai';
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

// Stands in for the database.
let storedMessages = JSON.stringify(earlierMessages);
let storedUsage: string | undefined;

async function runTurn(newMessage: UIMessage) {
  const messages = await validateUIMessages({
    messages: [...JSON.parse(storedMessages), newMessage],
  });
  const usage = tokenUsage({
    snapshot: storedUsage
      ? (JSON.parse(storedUsage) as TokenUsageSnapshot)
      : undefined,
  });

  const result = streamText({
    model: chatModel,
    tools,
    stopWhen: isStepCount(5),
    messages: await convertToModelMessages(messages),
    onStepEnd: usage.onStepEnd,
    // Same steps as the full example on the "Compaction" docs page.
    prepareStep: async ({ messages }) => {
      if ((usage.last?.inputTokens ?? 0) < COMPACTION_THRESHOLD) return;

      const { system, custom, older, recent } = splitMessages({
        messages,
        keepRecentExchanges: 4,
        keepCurrentTurn: true,
      });
      if (older.length === 0) return;

      const { summary: previousSummary, messages: toSummarize } =
        extractSummary(older);
      const { text } = await generateText({
        model: summaryModel,
        instructions: 'Summarize the conversation concisely.',
        messages: [
          ...(previousSummary ? [previousSummary] : []),
          ...toSummarize,
          { role: 'user', content: 'Update the conversation summary.' },
        ],
      });

      const next = [
        ...system,
        ...custom,
        createSummaryMessage(text),
        ...recent,
      ];
      const checked = validateModelMessages({
        messages: next,
        previousMessages: messages,
      });
      if (!checked.valid) {
        throw new Error(checked.issues.map(i => i.message).join('; '));
      }
      return { messages: checked.messages };
    },
  });

  // Same steps as the "Chatbot Message Persistence" docs page.
  const stream = toUIMessageStream({
    stream: result.stream,
    originalMessages: messages,
    generateMessageId: () => `assistant-for-${newMessage.id}`,
    onEnd: ({ messages }) => {
      storedMessages = JSON.stringify(messages);
    },
  });

  let streamedChunks = '';
  for await (const chunk of stream) streamedChunks += JSON.stringify(chunk);
  storedUsage = JSON.stringify(usage.toJSON());

  return {
    streamedChunks,
    responseMessages: JSON.stringify(await result.responseMessages),
  };
}

const turn1 = await runTurn(userMessage('user-5', 'Question 5.'));
const turn1Calls = chatModel.doStreamCalls.length;
const turn1Summaries = summaryModel.doGenerateCalls.length;
printPrompts(1, chatModel.doStreamCalls);
printStored(JSON.parse(storedMessages));

console.log('\nIs the summary in...');
console.log('  the UI message stream?  ', turn1.streamedChunks.includes('SUMMARY'));
console.log('  result.responseMessages?', turn1.responseMessages.includes('SUMMARY'));
console.log('  the stored UI messages? ', storedMessages.includes('SUMMARY'));

await runTurn(userMessage('user-6', 'Question 6.'));
printPrompts(2, chatModel.doStreamCalls.slice(turn1Calls));

console.log('\nSummary calls');
console.log('  turn 1:', turn1Summaries);
console.log('  turn 2:', summaryModel.doGenerateCalls.length - turn1Summaries);
