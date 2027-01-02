import type { PDFDocumentLoadingTask, PDFWorker } from "pdfjs-dist";
import type { Currency } from "@/lib/money";
import { parsePdfLayout, type Cell, type DocumentKind } from "./pdf-layouts";
import { sourceToken } from "./pdf-source";

export class ReviewError extends Error {}

export async function readPdf(
  file: File,
  kind: DocumentKind,
  household: { id: string; name: string; currency: Currency },
  today: string,
  cancel: AbortSignal,
) {
  if (file.size > 10 * 1024 * 1024)
    throw new ReviewError("Choose a PDF of 10 MiB or less.");
  const failure = new AbortController();
  const signal = AbortSignal.any([
    cancel,
    failure.signal,
    AbortSignal.timeout(30000),
  ]);
  let port: Worker | undefined;
  let worker: PDFWorker | undefined;
  let task: PDFDocumentLoadingTask | undefined;
  const pages: Cell[][] = [];
  const interrupted = new Promise<never>((_, reject) => {
    signal.addEventListener("abort", () => reject(signal.reason), {
      once: true,
    });
  });
  const encrypted = new ReviewError(
    "Encrypted PDFs are not supported. Choose an unencrypted copy.",
  );
  async function extract() {
    signal.throwIfAborted();
    const data = await file.arrayBuffer();
    if (new TextDecoder().decode(data.slice(0, 5)) !== "%PDF-")
      throw new ReviewError("This file is not a PDF.");
    // Compute before PDF.js transfers the original buffer to the worker.
    const digest = await crypto.subtle.digest("SHA-256", data);
    const pdf = await import("pdfjs-dist");
    signal.throwIfAborted();
    // Own the port so even a hung worker can be terminated. Never fall back
    // to running an untrusted document on the main thread.
    port = new Worker(`/pdfjs/worker-${pdf.version}.mjs`, { type: "module" });
    port.onerror = port.onmessageerror = () =>
      failure.abort(new ReviewError("The PDF reader could not start."));
    worker = pdf.PDFWorker.create({ port, verbosity: 0 });
    task = pdf.getDocument({
      data,
      worker,
      verbosity: 0,
      stopAtErrors: true,
      useWorkerFetch: false,
      disableFontFace: true,
      useSystemFonts: false,
      useWasm: false,
    });
    task.onPassword = () => failure.abort(encrypted);
    const doc = await task.promise;
    if (doc.numPages > 50)
      throw new ReviewError("Choose a PDF with at most 50 pages.");
    const { info } = await doc.getMetadata();
    if ((info as { EncryptFilterName?: string }).EncryptFilterName)
      throw encrypted;

    let characters = 0;
    for (let n = 1; n <= doc.numPages; n++) {
      signal.throwIfAborted();
      const page = await doc.getPage(n);
      const cells: Cell[] = [];
      const reader = page.streamTextContent().getReader();
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        signal.throwIfAborted();
        const chunk: Awaited<ReturnType<typeof page.getTextContent>> = value;
        for (const item of chunk.items) {
          if (!("str" in item) || !item.str.trim()) continue;
          characters += item.str.length;
          if (characters > 1000000 || cells.length >= 20000)
            throw new ReviewError("This PDF contains too much text to review.");
          const [a, b, c, d, x, y] = item.transform;
          if (
            page.rotate ||
            b ||
            c ||
            a <= 0 ||
            d <= 0 ||
            !Number.isFinite(x + y)
          )
            throw new ReviewError("Use a horizontal, unrotated document.");
          cells.push({ x, y, text: item.str.trim() });
        }
      }
      page.cleanup();
      if (!cells.length)
        throw new ReviewError(
          "Every page needs selectable text. Scans are unsupported.",
        );
      pages.push(cells);
    }
    const rows = parsePdfLayout({
      kind,
      today,
      pages,
      currency: household.currency,
    });
    return Promise.all(
      rows.map(async (row) => ({
        ...row,
        id: crypto.randomUUID(),
        sourceToken: await sourceToken(household.id, digest, kind, row),
      })),
    );
  }

  try {
    return await Promise.race([extract(), interrupted]);
  } catch (error) {
    if (error instanceof ReviewError) throw error;
    if (signal.reason?.name === "TimeoutError")
      throw new ReviewError("Reading took longer than 30 seconds.");
    if (error instanceof Error && "code" in error) {
      if (error.code === "too-many-rows")
        throw new ReviewError("Choose a document with at most 500 entries.");
      if (error.code === "missing-currency")
        throw new ReviewError("This document doesn’t state a currency.");
      if (error.code === "mixed-currency")
        throw new ReviewError("This document mixes currencies.");
      if (error.code === "currency-mismatch" && "document" in error)
        throw new ReviewError(
          `This document is in ${error.document}. ${household.name} uses ${household.currency}.`,
        );
      if (error.code === "unsupported-layout")
        throw new ReviewError(
          "Could not recognize this layout. Check the document type.",
        );
    }
    throw new ReviewError(
      "Could not read this PDF. Check that the file is complete.",
    );
  } finally {
    pages.length = 0;
    // Do not wait on a worker that stopped responding.
    void task?.destroy().catch(() => {});
    worker?.destroy();
    port?.terminate();
  }
}
