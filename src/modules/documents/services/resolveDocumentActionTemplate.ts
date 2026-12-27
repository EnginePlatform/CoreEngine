import type {
  EntityAction,
  EntityActionDocumentSettings,
  EntityActionDocumentTemplateSource,
} from '@/interfaces'
import { bridgeReadItem } from '@/core/graphql/itemsBridge'
import {
  coerceRecordId,
  resolveRecordFieldValue,
} from '@/modules/documents/services/docEngineRecordFilters'

export function documentActionTemplateSource(
  document: EntityActionDocumentSettings | null | undefined,
): EntityActionDocumentTemplateSource {
  if (document?.templateSource === 'path' || document?.templateSource === 'template') {
    return document.templateSource
  }
  return document?.templatePath?.trim() ? 'path' : 'template'
}

export interface ResolvedDocumentActionTemplate {
  templateId: string | null
  fromPath: boolean
  missingPathValue: boolean
}

/** Resolve the DocEngine template for a detail openDocument action. */
export async function resolveDocumentActionTemplate(
  action: EntityAction,
  record: Record<string, unknown> | null | undefined,
  collection: string | null | undefined,
): Promise<ResolvedDocumentActionTemplate> {
  const source = documentActionTemplateSource(action.document)
  if (source === 'path') {
    const templatePath = action.document?.templatePath?.trim() || ''
    if (!templatePath) {
      return {
        templateId: null,
        fromPath: true,
        missingPathValue: true,
      }
    }
    const host = await ensureTemplatePathRoot(record, templatePath, collection)
    const value = await resolveRecordFieldValue(host, templatePath, collection)
    const templateId = coerceRecordId(value)
    return {
      templateId,
      fromPath: true,
      missingPathValue: !templateId,
    }
  }

  const templateId = action.document?.templateId?.trim() || null
  return {
    templateId,
    fromPath: false,
    missingPathValue: false,
  }
}

async function ensureTemplatePathRoot(
  record: Record<string, unknown> | null | undefined,
  templatePath: string,
  collection: string | null | undefined,
): Promise<Record<string, unknown> | null | undefined> {
  const root = templatePath.split('.')[0]?.trim() || ''
  const hostId = coerceRecordId(record?.id)
  if (!record || !root || record[root] !== undefined || !collection?.trim() || !hostId) {
    return record
  }
  try {
    return await bridgeReadItem(collection, hostId, {
      fields: ['id', root, `${root}.id`],
    })
  } catch {
    return record
  }
}
