/**
 * Merge every PDF attached to a record into one preview document.
 */
import { PDFDocument } from 'pdf-lib'
import { listRecordFiles, loadAsset } from '../adapters/filesAdapter.js'
import { findOneRecord } from '../adapters/records/facade.js'
import type { MeUser } from '../adapters/usersAdapter.js'
import { assertMeEntityPermission } from '../services/rolePermissions.js'

export interface MergeRecordPdfsInput {
  collectionName: string
  recordId: string
}

export interface MergeRecordPdfsResult {
  collectionName: string
  recordId: string
  fileCount: number
  filename: string
  mimeType: string
  dataBase64: string
}

function asString(value: unknown): string {
  return value == null ? '' : String(value).trim()
}

function isPdfFile(row: Record<string, unknown>): boolean {
  const mime = asString(row.type || row.mime_type || row.mimeType).toLowerCase()
  const name = asString(row.filename_download || row.filename || row.title).toLowerCase()
  return mime === 'application/pdf' || name.endsWith('.pdf')
}

function fileSortKey(row: Record<string, unknown>): string {
  return asString(
    row.filename_download || row.filename || row.title || row.uploaded_on || row.id,
  )
}

export async function mergeRecordPdfs(
  me: MeUser,
  input: MergeRecordPdfsInput,
): Promise<MergeRecordPdfsResult> {
  const collectionName = asString(input.collectionName)
  const recordId = asString(input.recordId)
  if (!collectionName) throw new Error('collectionName is required')
  if (!recordId) throw new Error('recordId is required')

  await assertMeEntityPermission(me, collectionName, 'read')
  await assertMeEntityPermission(me, collectionName, 'seeFiles')
  await findOneRecord(collectionName, recordId, ['id'], { me })

  const files = (await listRecordFiles(collectionName, recordId, null))
    .filter(isPdfFile)
    .sort((a, b) => fileSortKey(a).localeCompare(fileSortKey(b)))

  if (!files.length) {
    throw new Error('No PDF files are attached to this record')
  }

  const merged = await PDFDocument.create()
  for (const file of files) {
    const id = asString(file.id)
    if (!id) continue
    const downloaded = await loadAsset(id)
    if (!downloaded?.buffer?.length) continue
    const source = await PDFDocument.load(downloaded.buffer, {
      ignoreEncryption: true,
    })
    const pages = await merged.copyPages(source, source.getPageIndices())
    for (const page of pages) merged.addPage(page)
  }

  if (merged.getPageCount() === 0) {
    throw new Error('No PDF pages could be merged')
  }

  const bytes = await merged.save()
  return {
    collectionName,
    recordId,
    fileCount: files.length,
    filename: `${collectionName}-${recordId}-reports.pdf`,
    mimeType: 'application/pdf',
    dataBase64: Buffer.from(bytes).toString('base64'),
  }
}
