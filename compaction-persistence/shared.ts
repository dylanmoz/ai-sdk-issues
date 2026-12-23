import { simulateReadableStream, tool, type UIMessage } from 'ai';
import { MockLanguageModelV4 } from 'ai/test';
import { z } from 'zod';

type Prompt = MockLanguageModelV4['doStreamCalls'][number]['prompt'];
type StreamPart =
  Awaited<ReturnType<MockLanguageModelV4['doStream']>>['stream'] extends ReadableStream<infer PART>
    ? PART
    : never;

export const COMPACTION_THRESHOLD = 500;

// A rough count, so that the mock model reports a usage that follows the prompt size.
const countTokens = (prompt: Prompt) =>
  Math.round(JSON.stringify(prompt).length / 4);

const usageFor = (prompt: Prompt) => {
  const total = countTokens(prompt);
  return {
    inputTokens: {
      total,
      noCache: total,
      cacheRead: undefined,
      cacheWrite: undefined,
    },
    outputTokens: { total: 10, text: 10, reasoning: undefined },
  };
};

// Calls the `lookup` tool once per turn, then answers.
export const chatModel: MockLanguageModelV4 = new MockLanguageModelV4({
  doStream: async ({ prompt }) => {
    const hasToolResult = prompt.at(-1)?.role === 'tool';
    const callNumber = chatModel.doStreamCalls.length;
    return {
      stream: simulateReadableStream<StreamPart>({
        chunks: hasToolResult
          ? [
              { type: 'text-start', id: 'text' },
              { type: 'text-delta', id: 'text', delta: 'Final answer.' },
              { type: 'text-end', id: 'text' },
              {
                type: 'finish',
                finishReason: { unified: 'stop', raw: undefined },
                usage: usageFor(prompt),
              },
            ]
          : [
              {
                type: 'tool-call',
                toolCallId: `call-${callNumber}`,
                toolName: 'lookup',
                input: '{}',
              },
              {
                type: 'finish',
                finishReason: { unified: 'tool-calls', raw: undefined },
                usage: usageFor(prompt),
              },
            ],
      }),
    };
  },
});

export const summaryModel: MockLanguageModelV4 = new MockLanguageModelV4({
  doGenerate: async ({ prompt }) => ({
    content: [
      {
        type: 'text',
        text: `SUMMARY ${summaryModel.doGenerateCalls.length} (made from ${countTokens(prompt)} tokens)`,
      },
    ],
    finishReason: { unified: 'stop', raw: undefined },
    usage: usageFor(prompt),
    warnings: [],
  }),
});

export const tools = {
  lookup: tool({
    description: 'Look something up.',
    inputSchema: z.object({}),
    execute: async () => 'Lookup result.',
  }),
};

export const userMessage = (id: string, text: string): UIMessage => ({
  id,
  role: 'user',
  parts: [{ type: 'text', text }],
});

const filler = ' lorem ipsum dolor sit amet'.repeat(12);

// Four finished exchanges that are already in the database.
export const earlierMessages: UIMessage[] = [1, 2, 3, 4].flatMap(n => [
  userMessage(`user-${n}`, `Question ${n}.${filler}`),
  {
    id: `assistant-${n}`,
    role: 'assistant',
    parts: [{ type: 'text', text: `Answer ${n}.${filler}` }],
  },
]);

const shorten = (text: string) =>
  text.length > 60 ? `${text.slice(0, 20)}...` : text;

export function printPrompts(
  turn: number,
  calls: MockLanguageModelV4['doStreamCalls'],
) {
  calls.forEach(({ prompt }, index) => {
    console.log(
      `\nTurn ${turn}, model call ${index + 1}: ${prompt.length} messages, ${countTokens(prompt)} tokens`,
    );
    for (const { role, content } of prompt) {
      const text =
        typeof content === 'string'
          ? content
          : content
              .map(part => (part.type === 'text' ? part.text : `[${part.type}]`))
              .join(' ');
      console.log(`  ${role}: ${shorten(text)}`);
    }
  });
}

export function printStored(messages: UIMessage[]) {
  console.log(`\nStored after turn 1: ${messages.length} UI messages`);
  for (const { id, parts } of messages) {
    const text = parts
      .map(part =>
        part.type === 'text'
          ? shorten(part.text)
          : part.type.startsWith('data-')
            ? JSON.stringify(part)
            : `[${part.type}]`,
      )
      .join(' ');
    console.log(`  ${id}: ${text}`);
  }
}
