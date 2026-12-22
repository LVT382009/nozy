export interface SSEMessage {
  event?: string;
  data: string;
}

/**
 * Parse a Server-Sent Events stream into messages.
 * Handles CRLF, comments, multi-line data, and a final message with no blank line.
 */
export async function* parseSSE(body: ReadableStream<Uint8Array>): AsyncGenerator<SSEMessage> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let eventName: string | undefined;
  let dataLines: string[] = [];

  const flush = (): SSEMessage | undefined => {
    if (dataLines.length === 0) {
      eventName = undefined;
      return undefined;
    }
    const message: SSEMessage = { data: dataLines.join("\n"), ...(eventName ? { event: eventName } : {}) };
    eventName = undefined;
    dataLines = [];
    return message;
  };

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let newline = buffer.search(/\r?\n/);
      while (newline !== -1) {
        const line = buffer.slice(0, newline);
        const consume = buffer[newline] === "\r" && buffer[newline + 1] === "\n" ? 2 : 1;
        buffer = buffer.slice(newline + consume);
        if (line === "") {
          const message = flush();
          if (message) yield message;
        } else if (line.startsWith(":")) {
          // Comment line; ignore.
        } else if (line.startsWith("event:")) {
          eventName = line.slice(6).trimStart();
        } else if (line.startsWith("data:")) {
          dataLines.push(line.startsWith("data: ") ? line.slice(6) : line.slice(5));
        }
        newline = buffer.search(/\r?\n/);
      }
    }
    buffer += decoder.decode();
    if (buffer !== "") {
      const line = buffer;
      if (line.startsWith("data:")) {
        dataLines.push(line.startsWith("data: ") ? line.slice(6) : line.slice(5));
      }
    }
    const last = flush();
    if (last) yield last;
  } finally {
    reader.releaseLock();
  }
}
