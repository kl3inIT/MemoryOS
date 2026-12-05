/// <reference types="node" />
// It listens for unhandled rejections on Node's process, where Vitest reports them.
import { render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useReaderWorker } from "./pdf-reader-worker";

// pdf.js rejects a worker's readiness when the worker is destroyed before it has started, as the shared reader worker
// is when its only reader unmounts first, for example when the original turns out to be unavailable.
const workers = vi.hoisted(() => [] as { destroyed: boolean }[]);
vi.mock("react-pdf", () => ({
  pdfjs: {
    GlobalWorkerOptions: {},
    PDFWorker: class {
      destroyed = false;
      #reject: (reason: Error) => void = () => undefined;
      promise = new Promise<void>((_, reject) => {
        this.#reject = reject;
      });
      constructor() {
        workers.push(this);
      }
      destroy() {
        this.destroyed = true;
        this.#reject(new Error("Worker was destroyed"));
      }
    },
  },
}));
vi.mock("./pdf-worker", () => ({ pdfWorkerUrl: "/pdf.worker.min.mjs" }));

function Reader() {
  useReaderWorker();
  return null;
}

afterEach(() => {
  workers.length = 0;
});

it("stops a worker that has not started yet without an unhandled rejection", async () => {
  const unhandled: unknown[] = [];
  const record = (reason: unknown) => unhandled.push(reason);
  process.on("unhandledRejection", record);
  try {
    render(<Reader />).unmount();
    await vi.waitFor(() => expect(workers[0]?.destroyed).toBe(true));
    await new Promise((settle) => setTimeout(settle, 20));
    expect(unhandled).toEqual([]);
  } finally {
    process.off("unhandledRejection", record);
  }
});
