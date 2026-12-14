// The terminal status of a chat stream: the `status` of its `outcome` event (COMPLETED, CANCELED or FAILED), or null.
export function terminalStatus(body) {
  const match = /(?:^|\n)event:\s*outcome\r?\n(?:[^\n]+\n)*?data:\s*(\{[^\n]*\})/.exec(body);
  if (!match) return null;
  try {
    return JSON.parse(match[1]).status || null;
  } catch (e) {
    return null;
  }
}
