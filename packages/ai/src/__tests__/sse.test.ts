import { describe, it, expect } from "vitest";
import { parseSseStream } from "../sse";
import { extractJson } from "../client";

function streamFrom(chunks: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
}

async function collect(stream: ReadableStream<Uint8Array>) {
  const out: Array<{ event: string; data: string }> = [];
  for await (const rec of parseSseStream(stream)) out.push(rec);
  return out;
}

describe("parseSseStream", () => {
  it("parses simple data events", async () => {
    const records = await collect(streamFrom(["data: hello\n\n", "data: world\n\n"]));
    expect(records.map((r) => r.data)).toEqual(["hello", "world"]);
  });

  it("handles multi-line data and named events", async () => {
    const records = await collect(streamFrom(["event: msg\ndata: a\ndata: b\n\n"]));
    expect(records[0]).toEqual({ event: "msg", data: "a\nb" });
  });

  it("handles chunks split mid-line", async () => {
    const records = await collect(streamFrom(["data: hel", "lo\n\n"]));
    expect(records[0]?.data).toBe("hello");
  });

  it("ignores comments/keepalives", async () => {
    const records = await collect(streamFrom([": keepalive\n\n", "data: x\n\n"]));
    expect(records.map((r) => r.data)).toEqual(["x"]);
  });
});

describe("extractJson", () => {
  it("extracts a fenced JSON object", () => {
    const raw = "Here is the plan:\n```json\n{\"a\": 1}\n```\nDone.";
    expect(extractJson<{ a: number }>(raw)).toEqual({ a: 1 });
  });

  it("extracts a bare JSON object with nested braces", () => {
    const raw = 'prefix {"steps":[{"id":"1"}]} suffix';
    expect(extractJson<{ steps: unknown[] }>(raw).steps).toHaveLength(1);
  });

  it("handles braces inside strings", () => {
    const raw = '{"text":"a } b"}';
    expect(extractJson<{ text: string }>(raw).text).toBe("a } b");
  });

  it("throws when no JSON is present", () => {
    expect(() => extractJson("no json here")).toThrow();
  });
});
