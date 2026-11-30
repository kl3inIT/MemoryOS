import { googleDriveFileId, parseGoogleDriveLinks } from "./google-drive-selection";

/** A folder or file ticked in the Drive picker; it is sent as the link a person could have pasted. */
export type PickedItem = {
  id: string;
  name: string;
  kind: "FOLDER" | "FILE";
  mimeType: string | null;
};

export function pickedLink(item: PickedItem) {
  return item.kind === "FOLDER"
    ? `https://drive.google.com/drive/folders/${item.id}`
    : `https://drive.google.com/file/d/${item.id}/view`;
}

/** The file IDs already chosen, through a tick or a pasted link. */
export function selectedIds(picked: PickedItem[], pastedLinks: string[]) {
  const ids = new Set(picked.map((item) => item.id));
  for (const link of pastedLinks) {
    const id = googleDriveFileId(link);
    if (id) ids.add(id);
  }
  return ids;
}

/** Adds an item; a ticked folder covers its descendants, so picked ones among those it has loaded go. */
export function tick(picked: PickedItem[], item: PickedItem, loadedDescendantIds: string[]) {
  const covered = new Set([item.id, ...loadedDescendantIds]);
  return [...picked.filter((candidate) => !covered.has(candidate.id)), item];
}

/** Removes a ticked item, or the pasted lines that name the same file. */
export function untick(picked: PickedItem[], pastedText: string, id: string) {
  if (picked.some((item) => item.id === id))
    return { picked: picked.filter((item) => item.id !== id), pastedText };
  const kept: string[] = [];
  for (const line of pastedText.split(/\r?\n/)) {
    const links = parseGoogleDriveLinks(line);
    if (!links.some((link) => googleDriveFileId(link) === id)) {
      kept.push(line);
      continue;
    }
    const rest = links.filter((link) => googleDriveFileId(link) !== id);
    if (rest.length) kept.push(rest.join(", "));
  }
  return { picked, pastedText: kept.join("\n") };
}

/** The links a selection submits: ticked items first, then pasted links. */
export function combinedLinks(picked: PickedItem[], pastedLinks: string[]) {
  return [...picked.map(pickedLink), ...pastedLinks];
}
