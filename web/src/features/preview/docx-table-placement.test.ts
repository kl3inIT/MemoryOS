// @vitest-environment jsdom
import { renderAsync } from "docx-preview";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { placeCitations } from "./citation-highlight";

/*
 * Word tables built here as `.docx` files and drawn by docx-preview, the reader's own renderer, so the passage is
 * placed in the markup the reader shows: a cell merged down over rows renders once, in its first row, while the
 * chunker writes its text in every row it spans.
 */

function crc32(bytes: Uint8Array) {
  let crc = ~0;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return ~crc >>> 0;
}

/** A zip archive of `files`, stored without compression, as small as a `.docx` can be. */
function zip(files: Record<string, string>): Blob {
  const encoder = new TextEncoder();
  const parts: Uint8Array[] = [];
  const directory: Uint8Array[] = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const path = encoder.encode(name);
    const data = encoder.encode(content);
    const crc = crc32(data);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, data.length, true);
    local.setUint32(22, data.length, true);
    local.setUint16(26, path.length, true);
    parts.push(new Uint8Array(local.buffer), path, data);
    const entry = new DataView(new ArrayBuffer(46));
    entry.setUint32(0, 0x02014b50, true);
    entry.setUint16(4, 20, true);
    entry.setUint16(6, 20, true);
    entry.setUint32(16, crc, true);
    entry.setUint32(20, data.length, true);
    entry.setUint32(24, data.length, true);
    entry.setUint16(28, path.length, true);
    entry.setUint32(42, offset, true);
    directory.push(new Uint8Array(entry.buffer), path);
    offset += 30 + path.length + data.length;
  }
  const size = directory.reduce((total, part) => total + part.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, Object.keys(files).length, true);
  end.setUint16(10, Object.keys(files).length, true);
  end.setUint32(12, size, true);
  end.setUint32(16, offset, true);
  return new Blob([...parts, ...directory, new Uint8Array(end.buffer)].map((part) => part.slice()));
}

const paragraph = (text: string) => `<w:p><w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`;
const cell = (merge?: "restart" | "continue", ...lines: string[]) =>
  `<w:tc><w:tcPr>${merge ? `<w:vMerge${merge === "restart" ? ' w:val="restart"' : ""}/>` : ""}</w:tcPr>${(lines.length ? lines : [""]).map(paragraph).join("")}</w:tc>`;
const plain = (text: string) => cell(undefined, text);
const row = (...cells: string[]) => `<w:tr>${cells.join("")}</w:tr>`;
const table = (...rows: string[]) => `<w:tbl><w:tblPr/>${rows.join("")}</w:tbl>`;

function docx(body: string): Blob {
  return zip({
    "[Content_Types].xml":
      '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
    "_rels/.rels":
      '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
    "word/document.xml":
      '<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
      `<w:body>${body}</w:body></w:document>`,
  });
}

async function draw(body: string): Promise<HTMLElement> {
  const container = document.createElement("div");
  await renderAsync(docx(body), container, document.createElement("div"), {
    className: "docx",
    inWrapper: false,
    breakPages: true,
  });
  document.body.replaceChildren(container);
  return container;
}

beforeEach(() => {
  // jsdom has no constructed stylesheets, which docx-preview adopts its styles as.
  document.adoptedStyleSheets = [];
});

afterEach(() => {
  Reflect.deleteProperty(document, "adoptedStyleSheets");
  document.body.replaceChildren();
});

describe("a Word table row placed in docx-preview's rendering", () => {
  it("is not placed on another table's row whose labels and values read the same, around a merged cell", async () => {
    // Table 1's second row reads "Name East July Qty Price 10 20"; table 2's third row is the cited one, its first
    // cell "East" / "July" merged down from the row above, which the chunker writes in both rows.
    const container = await draw(
      table(
        row(plain("FullName East"), plain("July Qty Price"), plain("10 20")),
        row(plain("Name East"), plain("July Qty Price"), plain("10 20")),
      ) +
        paragraph("") +
        table(
          row(plain("Name"), plain("Qty"), plain("Price")),
          row(cell("restart", "East", "July"), plain("99"), plain("90")),
          row(cell("continue"), plain("10"), plain("20")),
        ),
    );
    expect(container.querySelectorAll("td[rowspan]")).toHaveLength(1);
    const [placed] = placeCitations(container, ["Name: East\nJuly\nQty: 10\nPrice: 20"]);
    expect(placed?.confidence).toBe("none");
    expect(placed?.range).toBeUndefined();
  });
});
