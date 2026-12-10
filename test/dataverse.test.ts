import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { test } from "node:test";
import { parseResponse } from "../src/dataverse.js";

test("binary responses preserve the original bytes in Base64", async () => {
  const signature = Uint8Array.of(
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  );

  for (const mediaType of ["application/octet-stream", "image/png"]) {
    const body = await parseResponse(
      new Response(signature, { headers: { "content-type": mediaType } }),
    );

    assert.ok(
      body && typeof body === "object" && "encoding" in body && "data" in body,
    );
    assert.equal(body.encoding, "base64");
    assert.ok(typeof body.data === "string");
    assert.deepEqual(Buffer.from(body.data, "base64"), Buffer.from(signature));
  }
});

test("JSON responses and errors are parsed, with a fallback for invalid JSON", async () => {
  const headers = { "content-type": "Application/JSON; charset=utf-8" };
  assert.deepEqual(await parseResponse(new Response('{"value":[]}', { headers })), {
    value: [],
  });
  assert.equal(
    await parseResponse(new Response("invalid JSON", { headers })),
    "invalid JSON",
  );

  const error = { error: { message: "Not found" } };
  assert.deepEqual(
    await parseResponse(
      new Response(JSON.stringify(error), {
        status: 404,
        headers: { "content-type": "application/problem+json" },
      }),
    ),
    error,
  );
});

test("text and Dataverse batch responses remain strings", async () => {
  const text = "example response";
  for (const mediaType of [
    "text/plain",
    "application/xml",
    "multipart/mixed; boundary=batch",
  ]) {
    const response = new Response(text, {
      headers: { "content-type": mediaType },
    });
    assert.equal(await parseResponse(response), text);
  }

  const error = new Response(text, {
    status: 500,
    headers: { "content-type": "application/octet-stream" },
  });
  assert.equal(await parseResponse(error), text);
});

test("204 and empty binary bodies return null", async () => {
  const headers = { "content-type": "application/octet-stream" };
  assert.equal(
    await parseResponse(new Response(null, { status: 204, headers })),
    null,
  );
  assert.equal(await parseResponse(new Response(null, { headers })), null);
});