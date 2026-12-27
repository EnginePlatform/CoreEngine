import { describe, expect, it, vi } from 'vitest'
import type { EntityAction } from '@/interfaces'

vi.mock('@/core/graphql/itemsBridge', () => ({
  bridgeReadItem: vi.fn(async () => ({ id: 'wl-1', equipment_set: 'set-1' })),
}))

vi.mock('@/modules/documents/services/docEngineRecordFilters', async () => {
  const actual = await vi.importActual<
    typeof import('@/modules/documents/services/docEngineRecordFilters')
  >('@/modules/documents/services/docEngineRecordFilters')
  return {
    ...actual,
    resolveRecordFieldValue: vi.fn(async () => ({ id: 'tmpl-from-path' })),
  }
})

function documentAction(
  document: NonNullable<EntityAction['document']>,
): EntityAction {
  return {
    id: 'act_report',
    name: 'generate_report',
    label: 'Generate report',
    displayType: 'document',
    behavior: 'openDocument',
    document,
  }
}

describe('resolveDocumentActionTemplate', () => {
  it('uses templatePath when the source is a field path', async () => {
    const { resolveDocumentActionTemplate } = await import(
      './resolveDocumentActionTemplate'
    )
    await expect(
      resolveDocumentActionTemplate(
        documentAction({
          templateSource: 'path',
          templateId: 'tmpl-fixed',
          templatePath: 'equipment_set.equipment_id.report',
        }),
        { id: 'wl-1' },
        'worklist',
      ),
    ).resolves.toEqual({
      templateId: 'tmpl-from-path',
      fromPath: true,
      missingPathValue: false,
    })
  })

  it('uses templateId when the source is a fixed template', async () => {
    const { resolveDocumentActionTemplate } = await import(
      './resolveDocumentActionTemplate'
    )
    await expect(
      resolveDocumentActionTemplate(
        documentAction({
          templateSource: 'template',
          templateId: 'tmpl-fixed',
          templatePath: 'equipment_set.equipment_id.report',
        }),
        { id: 'wl-1' },
        'worklist',
      ),
    ).resolves.toEqual({
      templateId: 'tmpl-fixed',
      fromPath: false,
      missingPathValue: false,
    })
  })

  it('falls back to templateId when no path is configured', async () => {
    const { resolveDocumentActionTemplate } = await import(
      './resolveDocumentActionTemplate'
    )
    await expect(
      resolveDocumentActionTemplate(
        documentAction({ templateId: 'tmpl-fixed' }),
        { id: 'wl-1' },
        'worklist',
      ),
    ).resolves.toEqual({
      templateId: 'tmpl-fixed',
      fromPath: false,
      missingPathValue: false,
    })
  })
})
