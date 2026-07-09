/**
 * Minimal, spec-correct Server-Sent-Events parser over a fetch body stream.
 * Yields { event, data } records; handles multi-line data, CRLF, comments,
 * and partial chunks across reads.
 */

export interface SseRecord {
  event: string;
  data: string;
}

export async function* parseSseStream(
  body: ReadableStream<Uint8Array>,
  signal?: AbortSignal,
): AsyncGenerator<SseRecord> {
  const reader = body.getReader();
  const decoder = new TextDecoder("utf-8");
  let buffer = "";
  let event = "message";
  let dataLines: string[] = [];

  const flush = (): SseRecord | null => {
    if (dataLines.length === 0) return null;
    const rec = { event, data: dataLines.join("\n") };
    event = "message";
    dataLines = [];
    return rec;
  };

  try {
    while (true) {
      if (signal?.aborted) {
        throw new DOMException("Aborted", "AbortError");
      }
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      let idx: number;
      // Process complete lines
      while ((idx = buffer.search(/\r\n|\n|\r/)) !== -1) {
        const line = buffer.slice(0, idx);
        const sepLen = buffer.startsWith("\r\n", idx) ? 2 : 1;
        buffer = buffer.slice(idx + sepLen);

        if (line === "") {
          const rec = flush();
          if (rec) yield rec;
          continue;
        }
        if (line.startsWith(":")) continue; // comment / keepalive
        const colon = line.indexOf(":");
        const field = colon === -1 ? line : line.slice(0, colon);
        let value2 = colon === -1 ? "" : line.slice(colon + 1);
        if (value2.startsWith(" ")) value2 = value2.slice(1);

        if (field === "event") event = value2;
        else if (field === "data") dataLines.push(value2);
        // id / retry fields are ignored intentionally
      }
    }
    const rec = flush();
    if (rec) yield rec;
  } finally {
    reader.releaseLock();
  }
}
