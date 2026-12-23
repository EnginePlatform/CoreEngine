/**
 * REST mirror of GraphQL generateDocument for n8n.
 * POST /api/v1/documents/generate
 * Contract: docs/generate-document-api.md
 */
import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { MeUser } from '../adapters/usersAdapter.js'
import { requireAuthenticatedUser } from '../auth/accessGuards.js'
import { readRolePreviewHeader } from '../auth/rolePreview.js'
import {
  DOCUMENTS_GENERATE_STUB_CODE,
  DocumentsGenerateStubError,
  generateDocument,
  type GenerateDocumentInput,
} from '../documents/generateDocument.js'
import { mergeRecordPdfs } from '../documents/mergeRecordPdfs.js'

function authHeaderFromRequest(request: FastifyRequest): string | null {
  return typeof request.headers.authorization === 'string'
    ? request.headers.authorization
    : null
}

function asObject(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  return value as Record<string, unknown>
}

export async function registerDocumentsRestApi(
  app: FastifyInstance,
): Promise<void> {
  app.post('/api/v1/documents/generate', async (request, reply) => {
    let me: MeUser
    try {
      me = await requireAuthenticatedUser({
        authorization: authHeaderFromRequest(request),
        rolePreview: readRolePreviewHeader(
          request.headers as Record<string, unknown>,
        ),
      })
    } catch {
      return reply
        .status(401)
        .send({ error: 'Authorization Bearer token required' })
    }

    const body = asObject(request.body)
    const input: GenerateDocumentInput = {
      collectionName: String(body.collectionName ?? '').trim(),
      recordId: String(body.recordId ?? '').trim(),
      templateId: String(body.templateId ?? '').trim(),
      outputFormat:
        body.outputFormat == null ? null : String(body.outputFormat),
      documentStatus:
        body.documentStatus == null ? null : String(body.documentStatus),
      persist: body.persist == null ? null : Boolean(body.persist),
      renderOutput:
        body.renderOutput == null ? null : Boolean(body.renderOutput),
      valuesOverride:
        body.valuesOverride &&
        typeof body.valuesOverride === 'object' &&
        !Array.isArray(body.valuesOverride)
          ? (body.valuesOverride as Record<string, unknown>)
          : null,
      upsertMode: body.upsertMode == null ? null : String(body.upsertMode),
      relatedInclude:
        body.relatedInclude == null
          ? null
          : (body.relatedInclude as Record<string, unknown> | string),
      attachToParent:
        body.attachToParent == null ? null : Boolean(body.attachToParent),
      outputFileName:
        body.outputFileName == null ? null : String(body.outputFileName),
    }

    try {
      const result = await generateDocument(me, input)
      return reply.send(result)
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Document generate failed'
      if (/required/i.test(message)) {
        return reply.status(400).send({ error: message })
      }
      if (
        error instanceof DocumentsGenerateStubError ||
        /not implemented yet/i.test(message)
      ) {
        // Missing DocEngine sibling / stub path returns 501.
        return reply.status(501).send({
          error: message,
          code: DOCUMENTS_GENERATE_STUB_CODE,
          stub: true,
        })
      }
      if (/not found/i.test(message)) {
        return reply.status(404).send({ error: message })
      }
      if (/permission denied|authentication|unauthorized/i.test(message)) {
        return reply.status(403).send({ error: message })
      }
      request.log.error({ err: error }, 'REST generateDocument failed')
      return reply.status(502).send({ error: message })
    }
  })

  app.post('/api/v1/documents/merge-record-pdfs', async (request, reply) => {
    let me: MeUser
    try {
      me = await requireAuthenticatedUser({
        authorization: authHeaderFromRequest(request),
        rolePreview: readRolePreviewHeader(
          request.headers as Record<string, unknown>,
        ),
      })
    } catch {
      return reply
        .status(401)
        .send({ error: 'Authorization Bearer token required' })
    }

    const body = asObject(request.body)
    try {
      const result = await mergeRecordPdfs(me, {
        collectionName: String(body.collectionName ?? '').trim(),
        recordId: String(body.recordId ?? '').trim(),
      })
      return reply.send({
        Success: true,
        Message: `Merged ${result.fileCount} PDF file(s).`,
        FileName: result.filename,
        Data: result.dataBase64,
        fileCount: result.fileCount,
      })
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'PDF merge failed'
      if (/required/i.test(message)) {
        return reply.status(400).send({ error: message })
      }
      if (/not found/i.test(message)) {
        return reply.status(404).send({ error: message })
      }
      if (/permission denied|authentication|unauthorized/i.test(message)) {
        return reply.status(403).send({ error: message })
      }
      if (/no pdf/i.test(message)) {
        return reply.status(404).send({
          Success: false,
          Message: message,
          error: message,
        })
      }
      request.log.error({ err: error }, 'REST mergeRecordPdfs failed')
      return reply.status(502).send({ error: message })
    }
  })
}
