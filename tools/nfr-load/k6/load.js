// Report 5.4 TC-PERF-003, -006, -007: 200 virtual users mixing search, chat, list pages and one safe form save.
import http from "k6/http";
import exec from "k6/execution";
import { sleep } from "k6";
import { Counter, Rate, Trend } from "k6/metrics";
import { parseAccounts } from "./lib/accounts.js";
import { signIn } from "./lib/login.js";
import { terminalStatus } from "./lib/sse.js";

const BASE = (__ENV.BASE_URL || "").replace(/\/+$/, "");
if (!BASE) throw new Error("BASE_URL is required, e.g. https://app.example.test");
const ACCOUNTS = parseAccounts(open(__ENV.ACCOUNTS_FILE || "/run/nfr/accounts.txt"));

const STEP_HOLD = __ENV.STEP_HOLD || "2m";
const HOLD_MINUTES = Number(__ENV.HOLD_MINUTES || 6);
// SMOKE=1: 2 VUs for 1 minute, a dry check of the accounts, the URLs and the thresholds before the full run.
const SMOKE = __ENV.SMOKE === "1";
if (!SMOKE && !(HOLD_MINUTES >= 5)) throw new Error("HOLD_MINUTES must be at least 5 (the 200-user hold)");
const THINK_MIN = Number(__ENV.THINK_MIN_S || 1);
const THINK_MAX = Number(__ENV.THINK_MAX_S || 4);
const SHARE = {
  search: Number(__ENV.SHARE_SEARCH || 0.35),
  list: Number(__ENV.SHARE_LIST || 0.35),
  chat: Number(__ENV.SHARE_CHAT || 0.2),
  save: Number(__ENV.SHARE_SAVE || 0.1),
};
const QUERIES = (__ENV.SEARCH_QUERIES || "policy,report,meeting,contract,schedule,budget").split(",");
const QUESTION = __ENV.CHAT_QUESTION || "Reply with one short sentence: what is a load test?";
const STALL_LIMIT = 5;

const KINDS = ["search", "list", "chat", "save", "save_read"];
const perKind = {};
for (const kind of KINDS) {
  perKind[`http_reqs{kind:${kind}}`] = ["count>=0"];
  perKind[`errors{kind:${kind}}`] = ["rate>=0"];
}

const FULL_MIX = {
  executor: "ramping-vus",
  startVUs: 0,
  gracefulRampDown: "30s",
  gracefulStop: "2m",
  stages: [
    { duration: "1m", target: 20 },
    { duration: STEP_HOLD, target: 20 },
    { duration: "1m", target: 50 },
    { duration: STEP_HOLD, target: 50 },
    { duration: "1m", target: 100 },
    { duration: STEP_HOLD, target: 100 },
    { duration: "1m", target: 200 },
    { duration: `${HOLD_MINUTES}m`, target: 200 },
    { duration: "1m", target: 0 },
  ],
};
const SMOKE_MIX = { executor: "constant-vus", vus: 2, duration: "1m", gracefulStop: "2m" };

export const options = {
  setupTimeout: "10m",
  noCookiesReset: true,
  summaryTrendStats: ["avg", "min", "med", "max", "p(90)", "p(95)", "p(99)"],
  scenarios: { mix: SMOKE ? SMOKE_MIX : FULL_MIX },
  thresholds: {
    // P-06: fewer than 1% errors. Above 10% the run stops at once (rate<=0.10 passes exactly 10%).
    // `errors` counts every API call that answered 4xx/5xx or not at all, and every chat stream that did not end COMPLETED.
    errors: ["rate<0.01", { threshold: "rate<=0.10", abortOnFail: true }],
    // P-03 search p95 ≤ 2 s; P-02 list and save p95 ≤ 1 s.
    "http_req_duration{kind:search}": ["p(95)<=2000"],
    "http_req_duration{kind:list}": ["p(95)<=1000"],
    "http_req_duration{kind:save}": ["p(95)<=1000"],
    // No target; listed so the summary reports them.
    "http_req_duration{kind:chat}": ["max>=0"],
    chat_stream_ms: ["max>=0"],
    ...perKind,
  },
};

const errors = new Rate("errors");
const reauth = new Counter("reauth");
const chatStream = new Trend("chat_stream_ms", true);

// Only pages a MEMBER holding the Basic Group may read (SEARCH_READ, CHAT_READ, or membership alone); no Source or Group management.
const LISTS = [
  "/api/chat/sessions?limit=20",
  "/api/chat/library?limit=20",
  "/api/chat/library/sources",
  "/api/chat/assistants",
  "/api/chat/projects",
  "/api/ai-costs/limits/mine",
  "/api/chat/models",
];

export function setup() {
  const sessions = ACCOUNTS.map((account, i) => ({ cookies: signIn(BASE, account, i + 1) }));
  return { sessions };
}

let signedInAs = -1;
let stalled = 0;

function applyCookies(cookies) {
  const jar = http.cookieJar();
  for (const [name, value] of Object.entries(cookies)) {
    jar.set(BASE, name, value, { path: "/", secure: BASE.startsWith("https"), http_only: true });
  }
}

function useAccount(data) {
  const index = (exec.vu.idInTest - 1) % ACCOUNTS.length;
  if (signedInAs !== index) {
    applyCookies(data.sessions[index].cookies);
    signedInAs = index;
  }
  return index;
}

function renew(index) {
  applyCookies(signIn(BASE, ACCOUNTS[index], index + 1));
  reauth.add(1);
}

function call(index, method, path, body, kind, name, extra = {}) {
  const params = {
    tags: { kind, name: name || path },
    timeout: "30s",
    headers: { Accept: "application/json", ...(extra.headers || {}) },
  };
  if (extra.timeout) params.timeout = extra.timeout;
  if (body !== null) {
    params.headers["Content-Type"] = "application/json";
    params.headers["X-MemoryOS-CSRF"] = "1";
  } else if (method !== "GET") {
    params.headers["X-MemoryOS-CSRF"] = "1";
  }
  const payload = body === null ? null : JSON.stringify(body);
  let res = http.request(method, `${BASE}${path}`, payload, params);
  if (res.status === 401) {
    renew(index);
    res = http.request(method, `${BASE}${path}`, payload, params);
  }
  if (!extra.deferError) errors.add(res.status === 0 || res.status >= 400, { kind });
  // k6 reports a request that timed out or never connected as status 0.
  if (res.status === 0) {
    stalled += 1;
    if (stalled >= STALL_LIMIT) {
      exec.test.abort(`${STALL_LIMIT} requests in a row timed out or failed to connect: the service is not answering`);
    }
  } else {
    stalled = 0;
  }
  return res;
}

function uuid() {
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === "x" ? r : (r & 3) | 8).toString(16);
  });
}

function pick(items) {
  return items[Math.floor(Math.random() * items.length)];
}

function search(index) {
  call(index, "POST", "/api/search", { query: pick(QUERIES), mediaTypes: [], sourceTypes: [], documentSetIds: [], page: 0, pageSize: 10 }, "search", "/api/search");
}

function list(index) {
  const path = pick(LISTS);
  call(index, "GET", path, null, "list", path.split("?")[0]);
}

// Saving the preferences with the values just read changes nothing and writes only the caller's own row.
function save(index) {
  const current = call(index, "GET", "/api/chat/preferences", null, "save_read", "/api/chat/preferences");
  if (current.status !== 200) return;
  const p = current.json();
  call(index, "PUT", "/api/chat/preferences", {
    autoScroll: p.autoScroll,
    defaultModelId: p.defaultModelId,
    pasteAsTile: p.pasteAsTile,
    personalPreferences: p.personalPreferences,
    reasoningEffortDefault: p.reasoningEffortDefault,
    temperatureDefault: p.temperatureDefault,
    workRole: p.workRole,
  }, "save", "/api/chat/preferences");
}

function chat(index) {
  const created = call(index, "POST", "/api/chat/sessions", { title: "nfr-load" }, "chat", "/api/chat/sessions");
  if (created.status !== 201) return;
  const session = created.json();
  const sent = call(
    index, "POST", `/api/chat/sessions/${session.id}/messages`,
    { clientRequestId: uuid(), parentMessageId: session.rootMessageId, text: QUESTION },
    "chat", "/api/chat/sessions/{id}/messages", { deferError: true },
  );
  // 202 is the only success; any other answer, or none (status 0), is one error and no stream is read.
  errors.add(sent.status !== 202, { kind: "chat" });
  if (sent.status === 202) {
    const stream = call(
      index, "GET", `/api/chat/sessions/${session.id}/messages/${sent.json().assistantMessageId}/events`,
      null, "chat", "/api/chat/sessions/{id}/messages/{id}/events",
      { headers: { Accept: "text/event-stream" }, timeout: "180s", deferError: true },
    );
    chatStream.add(stream.timings.duration);
    errors.add(!(stream.status === 200 && terminalStatus(String(stream.body)) === "COMPLETED"), { kind: "chat" });
  }
  call(index, "DELETE", `/api/chat/sessions/${session.id}`, null, "chat", "/api/chat/sessions/{id}");
}

export default function (data) {
  const index = useAccount(data);
  const roll = Math.random() * (SHARE.search + SHARE.list + SHARE.chat + SHARE.save);
  if (roll < SHARE.search) search(index);
  else if (roll < SHARE.search + SHARE.list) list(index);
  else if (roll < SHARE.search + SHARE.list + SHARE.chat) chat(index);
  else save(index);
  sleep(THINK_MIN + Math.random() * (THINK_MAX - THINK_MIN));
}
