import { beforeEach, describe, expect, it, vi } from 'vitest'

const generateDocumentPdfBlob = vi.fn()

vi.mock('@docengine/editor', () => ({
  generateDocumentPdfBlob: (...args: unknown[]) => generateDocumentPdfBlob(...args),
}))

describe('preloadDocumentPdfRenderer', () => {
  beforeEach(() => {
    vi.resetModules()
    generateDocumentPdfBlob.mockReset()
    generateDocumentPdfBlob.mockResolvedValue(new Blob(['%PDF'], { type: 'application/pdf' }))
  })

  it('loads the PDF renderer once and reuses the same warmup', async () => {
    const { preloadDocumentPdfRenderer } = await import('./docPdfWarmup')

    await Promise.all([preloadDocumentPdfRenderer(), preloadDocumentPdfRenderer()])
    await preloadDocumentPdfRenderer()

    expect(generateDocumentPdfBlob).toHaveBeenCalledTimes(1)
    expect(generateDocumentPdfBlob).toHaveBeenCalledWith(
      expect.objectContaining({
        blocks: [],
        fieldSchemas: {},
      }),
      { download: false },
    )
  })

  it('retries warmup after a failed first load', async () => {
    generateDocumentPdfBlob
      .mockRejectedValueOnce(new Error('pdf engine unavailable'))
      .mockResolvedValueOnce(new Blob(['%PDF'], { type: 'application/pdf' }))

    const { preloadDocumentPdfRenderer } = await import('./docPdfWarmup')

    await preloadDocumentPdfRenderer()
    await preloadDocumentPdfRenderer()

    expect(generateDocumentPdfBlob).toHaveBeenCalledTimes(2)
  })
})
