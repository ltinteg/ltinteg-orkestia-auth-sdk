// verify(): local RS256 keys, no network (node:test, built dist).
import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import { createOrkestiaAuth } from "../dist/index.js";

const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: "jwk" }), kid: "test", alg: "RS256", use: "sig" };
const part = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");

function makeToken(changes = {}, header = { alg: "RS256", kid: "test" }) {
  const input = `${part(header)}.${part({
    iss: "https://login.orkestia.dev",
    aud: "client-key",
    exp: Math.floor(Date.now() / 1000) + 600,
    sub: "eu-1",
    ...changes, // undefined removes the claim
  })}`;
  return `${input}.${sign("sha256", Buffer.from(input), privateKey).toString("base64url")}`;
}

function verify(t, token, config = {}) {
  t.mock.method(globalThis, "fetch", async () => Response.json({ keys: [jwk] }));
  const storage = { getItem: () => null, setItem() {}, removeItem() {} };
  return createOrkestiaAuth({ clientKey: "client-key", storage, ...config }).verify(token);
}

test("verify accepts a token of this app", async (t) => {
  assert.equal((await verify(t, makeToken())).sub, "eu-1");
});

test("verify accepts apps listed in additionalClientKeys only", async (t) => {
  const config = { additionalClientKeys: ["second-key"] };
  assert.equal((await verify(t, makeToken({ aud: "second-key" }), config)).aud, "second-key");
  t.mock.restoreAll();
  await assert.rejects(verify(t, makeToken({ aud: "third-key" }), config));
});

test("verify uses the configured issuer", async (t) => {
  const token = makeToken({ iss: "https://id.example" });
  assert.equal((await verify(t, token, { issuer: "https://id.example" })).sub, "eu-1");
});

for (const [name, changes, header] of [
  ["another app", { aud: "second-key" }],
  ["missing aud", { aud: undefined }],
  ["missing exp", { exp: undefined }],
  ["expired", { exp: 1 }],
  ["missing iss", { iss: undefined }],
  ["another iss", { iss: "https://other.example" }],
  ["empty alg", {}, { alg: "", kid: "test" }],
  ["another alg", {}, { alg: "HS256", kid: "test" }],
  ["unknown kid", {}, { alg: "RS256", kid: "unknown" }],
  ["missing kid", {}, { alg: "RS256" }],
]) {
  test(`verify rejects: ${name}`, async (t) => {
    await assert.rejects(verify(t, makeToken(changes, header)));
  });
}
