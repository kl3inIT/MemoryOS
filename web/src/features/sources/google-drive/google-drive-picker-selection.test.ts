import { describe, expect, it } from "vitest";
import type { GoogleDriveSelectionPolicyResponse } from "@/lib/hey-api/types.gen";
import {
  combinedLinks,
  pickedLink,
  selectedIds,
  tick,
  untick,
  type PickedItem,
} from "./google-drive-picker-selection";
import { googleDriveSelectionError } from "./google-drive-selection";

const folder = (id: string): PickedItem => ({
  id,
  name: `Folder ${id}`,
  kind: "FOLDER",
  mimeType: "application/vnd.google-apps.folder",
});
const file = (id: string): PickedItem => ({
  id,
  name: `File ${id}`,
  kind: "FILE",
  mimeType: "text/plain",
});
const policy = {
  maxExplicitRootsPerSource: 1000,
  maxLinkedDocuments: 1000,
  maxRequestBytes: 1_000_000,
} as GoogleDriveSelectionPolicyResponse;

describe("Google Drive picker selection", () => {
  it("turns a picked folder or file into its canonical link", () => {
    expect(pickedLink(folder("f1"))).toBe("https://drive.google.com/drive/folders/f1");
    expect(pickedLink(file("d1"))).toBe("https://drive.google.com/file/d/d1/view");
  });

  it("ticking a folder drops a picked item among its loaded descendants", () => {
    const picked = tick([file("child"), file("other")], folder("parent"), ["child", "grandchild"]);
    expect(picked.map((item) => item.id)).toEqual(["other", "parent"]);
  });

  it("ticking an item already picked keeps one entry", () => {
    expect(tick([file("a")], file("a"), []).map((item) => item.id)).toEqual(["a"]);
  });

  it("selected ids hold picked items and pasted links", () => {
    expect(
      selectedIds([file("a")], ["https://drive.google.com/drive/folders/b", "not a link"]),
    ).toEqual(new Set(["a", "b"]));
  });

  it("unticking a pasted id removes exactly that line", () => {
    const pastedText = [
      "https://drive.google.com/drive/folders/keep",
      "https://drive.google.com/file/d/drop/view",
      "https://drive.google.com/drive/folders/also",
    ].join("\n");
    expect(untick([file("a")], pastedText, "drop")).toEqual({
      picked: [file("a")],
      pastedText:
        "https://drive.google.com/drive/folders/keep\nhttps://drive.google.com/drive/folders/also",
    });
    expect(untick([file("a"), file("b")], pastedText, "a")).toEqual({
      picked: [file("b")],
      pastedText,
    });
  });

  it("combines picked links first, then pasted links", () => {
    expect(combinedLinks([folder("f")], ["https://drive.google.com/file/d/p/view"])).toEqual([
      "https://drive.google.com/drive/folders/f",
      "https://drive.google.com/file/d/p/view",
    ]);
  });

  it("a ticked item and a pasted link of the same file are one duplicate", () => {
    const links = combinedLinks([file("same")], ["https://drive.google.com/open?id=same"]);
    const error = googleDriveSelectionError({ scopeMode: "SPECIFIC", links }, policy);
    expect(error).toEqual({
      app: "These links name a file or folder already listed: {{links}}. Remove the repeated links.",
      values: { links: "https://drive.google.com/open?id=same" },
    });
  });
});
