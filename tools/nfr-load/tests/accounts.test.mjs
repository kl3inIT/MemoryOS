import test from "node:test";
import assert from "node:assert/strict";
import { parseAccounts } from "../k6/lib/accounts.js";
import { loginFormAction } from "../k6/lib/html.js";

test("parses accounts, skipping comments and blanks, keeping colons in the password", () => {
  const accounts = parseAccounts("# header\n\na@x.test:p:w\r\nb@x.test:q\n");
  assert.deepEqual(accounts, [
    { username: "a@x.test", password: "p:w" },
    { username: "b@x.test", password: "q" },
  ]);
});

test("rejects a malformed line without echoing it", () => {
  assert.throws(() => parseAccounts("a@x.test:ok\nsecret-without-colon\n"), (e) => {
    assert.match(e.message, /line 2/);
    assert.doesNotMatch(e.message, /secret-without-colon/);
    return true;
  });
  assert.throws(() => parseAccounts("a@x.test:\n"), /line 1/);
  assert.throws(() => parseAccounts("# only a comment\n"), /no accounts/);
});

test("reads the login form action whatever the attribute order", () => {
  const html = '<form id="kc-form-login" onsubmit="x" action="https://id.test/a?x=1&amp;y=2" method="post">';
  assert.equal(loginFormAction(html), "https://id.test/a?x=1&y=2");
  assert.equal(loginFormAction('<form action="/a" id="kc-form-login">'), "/a");
  assert.equal(loginFormAction("<form id=other action=/a>"), null);
});

test("reads the terminal status of a chat stream", async () => {
  const { terminalStatus } = await import("../k6/lib/sse.js");
  const stream = (status) =>
    `event: delta\ndata: {"text":"hi"}\n\nevent: outcome\nid: 3\ndata: {"status":"${status}","failureCode":null}\n\n`;
  assert.equal(terminalStatus(stream("COMPLETED")), "COMPLETED");
  assert.equal(terminalStatus(stream("FAILED")), "FAILED");
  assert.equal(terminalStatus("event: delta\ndata: {\"status\":\"COMPLETED\"}\n\n"), null);
  assert.equal(terminalStatus("event: outcome\n\ndata: {\"status\":\"COMPLETED\"}\n\n"), null);
  assert.equal(terminalStatus(""), null);
});
