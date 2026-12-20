// The action URL of Keycloak's login form, or null when the page has no such form.
export function loginFormAction(html) {
  const form = /<form\b[^>]*\bid="kc-form-login"[^>]*>/i.exec(html);
  if (!form) return null;
  const action = /\baction="([^"]+)"/i.exec(form[0]);
  return action ? action[1].replace(/&amp;/g, "&") : null;
}
