import assert from "node:assert/strict";
import test from "node:test";
import { BoundedCapture } from "../src/capture.js";

test("bounded capture retains the head and tail", () => {
  const capture = new BoundedCapture(10);
  capture.append(Buffer.from("abcdefgh"));
  capture.append(Buffer.from("ijklmnop"));

  assert.equal(capture.bytes, 16);
  assert.equal(capture.truncated, true);
  assert.equal(capture.text(), "abcde\n... 6 bytes omitted ...\nlmnop");
});

test("bounded capture preserves short output exactly", () => {
  const capture = new BoundedCapture(16);
  capture.append(Buffer.from("hello"));

  assert.equal(capture.bytes, 5);
  assert.equal(capture.truncated, false);
  assert.equal(capture.text(), "hello");
});
