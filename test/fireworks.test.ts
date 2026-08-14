import assert from "node:assert/strict";
import test from "node:test";
import { FireworksClient } from "../src/provider/fireworks.js";
import type { ChatMessage } from "../src/types.js";

const messages: ChatMessage[] = [{ role: "user", content: "inspect" }];

test("Fireworks client sends exactly one shell definition and parses its call", async () => {
  let requestBody: Record<string, unknown> | undefined;
  const mockFetch = (async (_input: string | URL | Request, init?: RequestInit) => {
    requestBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
    return new Response(JSON.stringify({
      id: "response-1",
      choices: [{
        message: {
          role: "assistant",
          content: null,
          tool_calls: [{
            id: "call-1",
            type: "function",
            function: { name: "shell", arguments: "{\"command\":\"pwd\",\"purpose\":\"Inspect the surface\"}" },
          }],
        },
        finish_reason: "tool_calls",
      }],
      usage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 },
    }), { status: 200, headers: { "x-request-id": "request-1" } });
  }) as typeof fetch;
  const client = new FireworksClient({ apiKey: "secret", model: "test-model", fetch: mockFetch });

  const decision = await client.complete(messages, true, new AbortController().signal);

  assert.equal(decision.toolCall?.command, "pwd");
  assert.equal(decision.toolCall?.purpose, "Inspect the surface");
  assert.equal(decision.requestId, "request-1");
  assert.equal(decision.usage.totalTokens, 12);
  assert.equal(requestBody?.parallel_tool_calls, false);
  assert.equal((requestBody?.tools as unknown[]).length, 1);
});

test("Fireworks client rejects parallel tool calls", async () => {
  const toolCall = (id: string) => ({
    id,
    type: "function",
    function: { name: "shell", arguments: "{\"command\":\"true\",\"purpose\":\"Check the surface\"}" },
  });
  const mockFetch = (async () => new Response(JSON.stringify({
    choices: [{ message: { role: "assistant", tool_calls: [toolCall("one"), toolCall("two")] } }],
  }), { status: 200 })) as typeof fetch;
  const client = new FireworksClient({ apiKey: "secret", model: "test-model", fetch: mockFetch });

  await assert.rejects(
    client.complete(messages, true, new AbortController().signal),
    /permits one/,
  );
});

test("Fireworks errors redact the API key", async () => {
  const apiKey = "do-not-print-this-key";
  const mockFetch = (async () => new Response(`bad credential ${apiKey}`, { status: 401 })) as typeof fetch;
  const client = new FireworksClient({ apiKey, model: "test-model", fetch: mockFetch });

  await assert.rejects(
    client.complete(messages, true, new AbortController().signal),
    (error: unknown) => {
      assert(error instanceof Error);
      assert.doesNotMatch(error.message, new RegExp(apiKey));
      assert.match(error.message, /\[REDACTED\]/);
      return true;
    },
  );
});

test("tool-disabled requests reject an unexpected tool call", async () => {
  const mockFetch = (async () => new Response(JSON.stringify({
    choices: [{
      message: {
        role: "assistant",
        tool_calls: [{
          id: "call",
          type: "function",
          function: { name: "shell", arguments: "{\"command\":\"true\",\"purpose\":\"Check the surface\"}" },
        }],
      },
    }],
  }), { status: 200 })) as typeof fetch;
  const client = new FireworksClient({ apiKey: "secret", model: "test-model", fetch: mockFetch });

  await assert.rejects(
    client.complete(messages, false, new AbortController().signal),
    /tools were disabled/,
  );
});
