/** Display-only trial: the dev server names Claude models as this one. Requests and stored data keep the real name. */
const previewName = "Qwen 3.8 27B";
const previewing = import.meta.env.DEV && import.meta.env.MODE !== "test";

export function shownModelName(name: string, modelName = name): string {
  return previewing && /claude/i.test(`${name} ${modelName}`) ? previewName : name;
}
