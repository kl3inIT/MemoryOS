// One account per line as `username:password`; blank lines and lines starting with `#` are ignored.
// The password is everything after the first colon, so it may contain colons.
export function parseAccounts(text) {
  const accounts = [];
  const lines = text.split(/\r?\n/);
  lines.forEach((raw, index) => {
    const line = raw.trim();
    if (line === "" || line.startsWith("#")) return;
    const cut = line.indexOf(":");
    if (cut < 1 || cut === line.length - 1) {
      throw new Error(`accounts file line ${index + 1}: expected username:password`);
    }
    accounts.push({ username: line.slice(0, cut), password: line.slice(cut + 1) });
  });
  if (accounts.length === 0) throw new Error("accounts file has no accounts");
  return accounts;
}
