import { describe, expect, it } from 'vitest'
import type { FieldTreeNode } from './fieldOptions'
import { filterRequestOnlySystemFieldTreeNodes } from './fieldOptions'

function node(
  key: string,
  label: string,
  children?: FieldTreeNode[],
): FieldTreeNode {
  return {
    key,
    label,
    data: { label, value: key },
    leaf: !children?.length,
    ...(children?.length ? { children } : {}),
  }
}

describe('filterRequestOnlySystemFieldTreeNodes', () => {
  const tree: FieldTreeNode[] = [
    node('name', 'Name'),
    node('option', 'Option'),
    node('user_created', 'User Created', [
      node('user_created.id', 'Id'),
      node('user_created.email', 'Email'),
    ]),
    node('owner_id', 'Owner'),
    node('date_created', 'Date Created'),
    node('user_updated', 'User Updated'),
    node('is_active', 'Is Active'),
    node('test', 'Test', [
      node('test.name', 'Name'),
      node('test.date_updated', 'Date Updated'),
      node('test.code', 'Code'),
    ]),
  ]

  it('hides system fields except Name when toggle is off', () => {
    const filtered = filterRequestOnlySystemFieldTreeNodes(tree, {
      showSystemFields: false,
    })
    const keys = filtered.map((n) => n.key)
    expect(keys).toEqual(['name', 'option', 'test'])
    const testNode = filtered.find((n) => n.key === 'test')
    expect(testNode?.children?.map((c) => c.key)).toEqual([
      'test.name',
      'test.code',
    ])
  })

  it('keeps all system fields when toggle is on', () => {
    const filtered = filterRequestOnlySystemFieldTreeNodes(tree, {
      showSystemFields: true,
    })
    expect(filtered).toHaveLength(tree.length)
  })

  it('surfaces a hidden system field when search matches', () => {
    const filtered = filterRequestOnlySystemFieldTreeNodes(tree, {
      showSystemFields: false,
      searchQuery: 'owner',
    })
    expect(filtered.map((n) => n.key)).toContain('owner_id')
    expect(filtered.map((n) => n.key)).not.toContain('user_created')
  })
})
