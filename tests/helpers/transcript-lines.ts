// Lines of a transcript as the tests build them

/** The ISO time `ms` after `base` */
export const atFrom = (base: number) => (ms: number) => new Date(base + ms).toISOString();

/** An assistant line whose one tool call is SendMessage */
export const sendMessageLine = (timestamp: string, id: string, to: string, message: string) => ({
  type: "assistant",
  timestamp,
  message: { content: [{ type: "tool_use", id, name: "SendMessage", input: { to, message } }] },
});
