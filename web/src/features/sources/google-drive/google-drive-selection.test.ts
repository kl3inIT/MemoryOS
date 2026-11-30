import { describe, expect, it } from "vitest";
import {
  googleDriveFileId,
  googleDriveSelectionError,
  withFailedGoogleDriveLink,
} from "./google-drive-selection";

const policy = {
  maxExplicitRootsPerSource: 1000,
  maxLinkedDocuments: 500,
  maxRequestBytes: 2_097_152,
};

describe("Google Drive selection admission", () => {
  it("counts the full UTF-8 request including the Source name and idempotency key", () => {
    const body = {
      name: "Tài liệu",
      credentialId: "81c51573-31a9-4e67-91c5-f276960c94af",
      requestId: "7c6d85d0-ddd4-445c-9fd0-280f2b3e5b19",
      scopeMode: "SPECIFIC" as const,
      links: ["https://docs.google.com/document/d/document-a/edit"],
    };
    const bytes = new TextEncoder().encode(JSON.stringify(body)).byteLength;
    expect(googleDriveSelectionError(body, { ...policy, maxRequestBytes: bytes })).toBeNull();
    expect(
      googleDriveSelectionError(body, { ...policy, maxRequestBytes: bytes - 1 }),
    ).not.toBeNull();
  });

  it("bounds hidden linked approvals independently of root capacity", () => {
    const body = {
      scopeMode: "SPECIFIC" as const,
      links: ["https://docs.google.com/document/d/document-a/edit"],
      linkedDocumentIds: ["visible", "hidden-on-another-page"],
    };
    expect(googleDriveSelectionError(body, { ...policy, maxLinkedDocuments: 2 })).toBeNull();
    expect(googleDriveSelectionError(body, { ...policy, maxLinkedDocuments: 1 })).not.toBeNull();
  });
});

// The same link forms as the server's GoogleDriveLinkTest, so the two readers stay in step.
describe("Google Drive link reading", () => {
  it.each([
    "https://drive.google.com/drive/folders/file_123-abc?usp=sharing",
    "https://drive.google.com/drive/u/0/folders/file_123-abc",
    "https://drive.google.com/file/d/file_123-abc/view",
    "https://drive.google.com/open?id=file_123-abc",
    "https://docs.google.com/document/d/file_123-abc/edit#heading=h.123",
    "https://docs.google.com/spreadsheets/d/file_123-abc/edit?gid=0",
    "https://docs.google.com/presentation/d/file_123-abc/edit",
  ])("reads the file ID of %s", (link) => {
    expect(googleDriveFileId(link)).toBe("file_123-abc");
  });

  it.each([
    "file_123-abc",
    "http://drive.google.com/drive/folders/file_123-abc",
    "https://drive.google.com.evil.test/drive/folders/file_123-abc",
    "https://owner@drive.google.com/drive/folders/file_123-abc",
    "https://drive.google.com:8443/drive/folders/file_123-abc",
    "https://drive.google.com/drive/u/0/my-drive",
    "https://drive.google.com/drive/folders/root",
    "https://drive.google.com/drive/folders/file%2Fother",
    "https://drive.google.com/open?id=first&id=second",
    "https://drive.google.com/open?id",
    "https://docs.google.com/document/d/e/published-id/pub",
  ])("refuses %s as the server does", (link) => {
    expect(googleDriveFileId(link)).toBeNull();
  });
});

describe("Google Drive link problems", () => {
  const specific = (links: string[]) => ({ scopeMode: "SPECIFIC" as const, links });

  it("names the links that are not Drive links, at most three and a count of the rest", () => {
    const bad = ["one", "two", "three", "four", "five"];
    const error = googleDriveSelectionError(
      specific(["https://drive.google.com/file/d/good/view", ...bad]),
      policy,
    );
    expect(error).toEqual({
      app: "These links are not Google Drive file or folder links: {{links}}. Paste HTTPS links to a specific file or folder.",
      values: {
        links: {
          app: "{{links}} and {{count}} more",
          values: { links: "one, two, three", count: 2 },
        },
      },
    });
  });

  it("names a link whose file an earlier link already names, even written differently", () => {
    const error = googleDriveSelectionError(
      specific([
        "https://drive.google.com/file/d/same/view",
        "https://drive.google.com/open?id=same",
      ]),
      policy,
    );
    expect(error).toEqual({
      app: "These links name a file or folder already listed: {{links}}. Remove the repeated links.",
      values: { links: "https://drive.google.com/open?id=same" },
    });
  });

  it("names the pasted link of the file the server reports, and nothing when none matches", () => {
    const links = [
      "https://drive.google.com/file/d/a/view",
      "https://drive.google.com/file/d/b/view",
    ];
    const unavailable = "This file is unavailable to the connected Google account.";
    expect(withFailedGoogleDriveLink(unavailable, "b", links)).toEqual({
      app: "{{message}} Link that failed: {{link}}",
      values: {
        message: { app: unavailable, values: undefined },
        link: links[1],
      },
    });
    expect(withFailedGoogleDriveLink(unavailable, "approved-file", links)).toBe(unavailable);
    expect(withFailedGoogleDriveLink(unavailable, null, links)).toBe(unavailable);
  });

  it("names a ticked item that failed by its name", () => {
    const unavailable = "This file is unavailable to the connected Google account.";
    const picked = [{ id: "plans", name: "Plans", kind: "FOLDER" as const, mimeType: null }];
    expect(withFailedGoogleDriveLink(unavailable, "plans", [], picked)).toEqual({
      app: "{{message}} Link that failed: {{link}}",
      values: { message: { app: unavailable, values: undefined }, link: "Plans" },
    });
  });
});
