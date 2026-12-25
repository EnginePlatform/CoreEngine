import { generateDocumentPdfBlob } from '@docengine/editor'

let warmupPromise: Promise<void> | null = null

const WARMUP_DOC = {
  time: 0,
  blocks: [],
  fieldSchemas: {},
  pageSetup: { format: 'a4', orientation: 'portrait' },
}

/**
 * Load pdfmake + font VFS before the first PDF preview.
 * DocEngine defers that ~12MB import until generateDocumentPdfBlob runs.
 */
export function preloadDocumentPdfRenderer(): Promise<void> {
  if (!warmupPromise) {
    warmupPromise = generateDocumentPdfBlob(WARMUP_DOC as never, {
      download: false,
    })
      .then(() => undefined)
      .catch(() => {
        warmupPromise = null
      })
  }
  return warmupPromise
}

/** Start PDF warmup after the current page paint so the first Generate is not cold. */
export function scheduleDocumentPdfWarmup(): void {
  const run = (): void => {
    void preloadDocumentPdfRenderer()
  }
  if (typeof requestIdleCallback === 'function') {
    requestIdleCallback(run, { timeout: 1200 })
    return
  }
  setTimeout(run, 0)
}
