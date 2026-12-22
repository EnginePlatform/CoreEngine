import { describe, expect, it } from 'vitest'
import {
  fileIdFromAssetUrl,
  stripDocumentAssetTickets,
  unsignedFileAssetUrl,
} from './filesProxy'

describe('file asset URLs', () => {
  it('parses asset ids and drops ticket query params', () => {
    expect(
      fileIdFromAssetUrl('/assets/file-1?width=1200&uid=u1&exp=1&sig=abc&access_token=jwt'),
    ).toEqual({ fileId: 'file-1', params: { width: '1200' } })
    expect(fileIdFromAssetUrl('/assets/file-1/sign')).toBeNull()
    expect(fileIdFromAssetUrl('https://cdn.example/logo.png')).toBeNull()
  })

  it('strips tickets from persisted document JSON', () => {
    const stripped = stripDocumentAssetTickets({
      blocks: [{ data: { url: '/assets/file-1?uid=u1&exp=9&sig=abc&width=1200' } }],
    })
    expect(stripped.blocks[0]?.data.url).toBe(unsignedFileAssetUrl('file-1', { width: '1200' }))
  })
})
