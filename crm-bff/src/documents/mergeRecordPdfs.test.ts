import { beforeEach, describe, expect, it, vi } from 'vitest'
import { PDFDocument } from 'pdf-lib'

const assertMeEntityPermission = vi.fn()
const findOneRecord = vi.fn()
const listRecordFiles = vi.fn()
const loadAsset = vi.fn()

vi.mock('../services/rolePermissions.js', () => ({
  assertMeEntityPermission: (...args: unknown[]) => assertMeEntityPermission(...args),
}))
vi.mock('../adapters/records/facade.js', () => ({
  findOneRecord: (...args: unknown[]) => findOneRecord(...args),
}))
vi.mock('../adapters/filesAdapter.js', () => ({
  listRecordFiles: (...args: unknown[]) => listRecordFiles(...args),
  loadAsset: (...args: unknown[]) => loadAsset(...args),
}))

import { mergeRecordPdfs } from './mergeRecordPdfs.js'

async function onePagePdf(): Promise<Buffer> {
  const doc = await PDFDocument.create()
  doc.addPage()
  return Buffer.from(await doc.save())
}

describe('mergeRecordPdfs', () => {
  const me = { id: 'u1' } as never

  beforeEach(() => {
    assertMeEntityPermission.mockReset()
    findOneRecord.mockReset()
    listRecordFiles.mockReset()
    loadAsset.mockReset()
    assertMeEntityPermission.mockResolvedValue(undefined)
    findOneRecord.mockResolvedValue({ id: 'wo-1' })
  })

  it('concatenates attached PDFs in filename order', async () => {
    const first = await onePagePdf()
    const second = await onePagePdf()
    listRecordFiles.mockResolvedValue([
      { id: 'f2', filename_download: 'b.pdf', type: 'application/pdf' },
      { id: 'f1', filename_download: 'a.pdf', type: 'application/pdf' },
      { id: 'img', filename_download: 'note.txt', type: 'text/plain' },
    ])
    loadAsset.mockImplementation(async (id: string) => ({
      buffer: id === 'f1' ? first : second,
    }))

    const result = await mergeRecordPdfs(me, {
      collectionName: 'work_order',
      recordId: 'wo-1',
    })
    expect(result.fileCount).toBe(2)
    expect(loadAsset.mock.calls.map((call) => call[0])).toEqual(['f1', 'f2'])
    const merged = await PDFDocument.load(Buffer.from(result.dataBase64, 'base64'))
    expect(merged.getPageCount()).toBe(2)
  })

  it('fails when the record has no PDF attachments', async () => {
    listRecordFiles.mockResolvedValue([
      { id: 'img', filename_download: 'scan.png', type: 'image/png' },
    ])
    await expect(
      mergeRecordPdfs(me, { collectionName: 'work_order', recordId: 'wo-1' }),
    ).rejects.toThrow(/No PDF files/)
  })

  it('refuses merge when the caller cannot read the parent record', async () => {
    findOneRecord.mockRejectedValue(new Error('Permission denied: read on work_order'))
    await expect(
      mergeRecordPdfs(me, { collectionName: 'work_order', recordId: 'wo-1' }),
    ).rejects.toThrow(/Permission denied/)
    expect(listRecordFiles).not.toHaveBeenCalled()
    expect(loadAsset).not.toHaveBeenCalled()
  })
})
