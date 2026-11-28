export interface DemoGroup {
  id: string
  name: string
  note: string
  count: number
  color: string
  avatar?: string
}

export const groups: DemoGroup[] = [
  { id: 'product', name: '产品研发群', note: '7 条新消息', count: 12, color: '#589cdd' },
  { id: 'project', name: '项目协作群', note: '最近今天活跃', count: 8, color: '#65b09b' },
  { id: 'global', name: '海外市场群', note: '消息已静音', count: 26, color: '#efa893' },
  { id: 'daily', name: '日常闲聊', note: '由你创建', count: 18, color: '#8c97c8' },
]

export const createdGroupKey = 'globalchat.demo.created-group'

export function readCreatedGroups(): DemoGroup[] {
  const stored = uni.getStorageSync(createdGroupKey)
  return Array.isArray(stored) ? stored : []
}

export function findGroup(id?: string): DemoGroup {
  return [...groups, ...readCreatedGroups()].find(group => group.id === id) ?? groups[0]
}
