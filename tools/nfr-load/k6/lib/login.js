import http from "k6/http";
import { loginFormAction } from "./html.js";

const REGISTRATION = "memoryos";

// The browser's sign-in: the API starts the authorization-code flow, Keycloak shows its login form, and the callback
// leaves a session cookie on the application origin. Errors name the account by position, never by credential.
export function signIn(base, account, position) {
  const jar = new http.CookieJar();
  const params = { jar, redirects: 10, tags: { kind: "auth" } };
  const start = http.get(`${base}/oauth2/authorization/${REGISTRATION}`, params);
  const action = loginFormAction(String(start.body));
  if (!action) {
    throw new Error(`account #${position}: no Keycloak login form (status ${start.status})`);
  }
  const origin = /^https?:\/\/[^/]+/.exec(start.url)[0];
  const done = http.post(
    action.startsWith("/") ? `${origin}${action}` : action,
    { username: account.username, password: account.password, credentialId: "" },
    params,
  );
  const cookies = {};
  const onBase = jar.cookiesForURL(`${base}/`);
  for (const name of Object.keys(onBase)) cookies[name] = onBase[name][0];
  if (done.status !== 200 || Object.keys(cookies).length === 0 || loginFormAction(String(done.body))) {
    throw new Error(
      `account #${position}: sign-in did not complete (status ${done.status}, error ${done.error_code}); wrong password or a pending required action`,
    );
  }
  const me = http.get(`${base}/api/identity/me`, { jar, tags: { kind: "auth" } });
  if (me.status !== 200) {
    throw new Error(`account #${position}: signed in but /api/identity/me answered ${me.status}`);
  }
  return cookies;
}
