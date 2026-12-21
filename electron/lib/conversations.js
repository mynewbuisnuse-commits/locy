// LOCY — this app was made by Abalayla (Ammar)
import { promises as fs } from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { filePath, ensureDir } from './paths.js'

const DIR = 'conversations'
const INDEX = 'index.json'
const MAX_CONTENT = 2_000_000

function now() {
  return new Date().toISOString()
}

function dir() {
  return ensureDir(filePath(DIR))
}

function conversationFile(id) {
  if (!/^[a-f0-9-]{36}$/i.test(id)) throw new Error('Invalid conversation id.')
  return path.join(dir(), `${id}.json`)
}

async function writeJsonAtomic(file, data) {
  const temp = `${file}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`
  await fs.writeFile(temp, JSON.stringify(data, null, 2), 'utf8')
  await fs.rename(temp, file)
}

function summaryOf(conversation) {
  const messages = Array.isArray(conversation.messages) ? conversation.messages : []
  const last = [...messages].reverse().find((m) => m.role !== 'system')
  const plain = String(last?.content || '').replace(/```[\s\S]*?```/g, ' [code] ').replace(/[#>*_`~\[\]]/g, '').replace(/\s+/g, ' ').trim()
  return {
    id: conversation.id,
    title: conversation.title || 'Untitled conversation',
    preview: plain.slice(0, 140),
    createdAt: conversation.createdAt,
    updatedAt: conversation.updatedAt,
    kind: conversation.kind || 'chat',
    providerId: conversation.providerId || null,
    modelId: conversation.modelId || null,
    messageCount: messages.length,
    projectPath: conversation.projectPath || null,
    favourite: Boolean(conversation.favourite),
    folder: conversation.folder || null,
    sourceIds: Array.isArray(conversation.sourceIds) ? conversation.sourceIds : [],
  }
}

let indexCache = null

async function readIndex() {
  if (indexCache) return indexCache
  await dir()
  try {
    const parsed = JSON.parse(await fs.readFile(path.join(dir(), INDEX), 'utf8'))
    if (Array.isArray(parsed.conversations)) {
      indexCache = parsed.conversations
      return indexCache
    }
  } catch {}
  const entries = await fs.readdir(dir()).catch(() => [])
  const conversations = []
  for (const entry of entries) {
    if (!entry.endsWith('.json') || entry === INDEX) continue
    try {
      const conv = JSON.parse(await fs.readFile(path.join(dir(), entry), 'utf8'))
      if (conv?.id && Array.isArray(conv.messages)) conversations.push(summaryOf(conv))
    } catch {}
  }
  indexCache = conversations.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
  await writeJsonAtomic(path.join(dir(), INDEX), { version: 1, conversations: indexCache })
  return indexCache
}

async function saveIndex(summaries) {
  indexCache = summaries.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
  await writeJsonAtomic(path.join(dir(), INDEX), { version: 1, conversations: indexCache })
}

export async function listConversations() {
  return await readIndex()
}

export async function getConversation(id) {
  const file = conversationFile(id)
  try {
    const conv = JSON.parse(await fs.readFile(file, 'utf8'))
    return conv
  } catch {
    return null
  }
}

export async function createConversation(input = {}) {
  await dir()
  const id = crypto.randomUUID()
  const timestamp = now()
  const conversation = {
    id,
    title: input.title || 'New conversation',
    createdAt: timestamp,
    updatedAt: timestamp,
    kind: input.kind || 'chat',
    providerId: input.providerId || null,
    modelId: input.modelId || null,
    projectPath: input.projectPath || null,
    folder: input.folder || null,
    sourceIds: Array.isArray(input.sourceIds) ? input.sourceIds : [],
    systemPrompt: input.systemPrompt || '',
    messages: [],
  }
  await writeJsonAtomic(conversationFile(id), conversation)
  const summaries = await readIndex()
  await saveIndex([summaryOf(conversation), ...summaries.filter((s) => s.id !== id)])
  return conversation
}

export async function saveConversation(input) {
  if (!input?.id) throw new Error('Conversation id is required.')
  const id = input.id
  const existing = await getConversation(id)
  const timestamp = now()
  const messages = Array.isArray(input.messages) ? input.messages.slice(0, 2000).map((message) => {
    const content = String(message.content || '')
    if (content.length > MAX_CONTENT) throw new Error('A message exceeded the maximum stored size.')
    return {
      id: message.id || crypto.randomUUID(),
      role: ['system', 'user', 'assistant'].includes(message.role) ? message.role : 'assistant',
      content,
      createdAt: message.createdAt || timestamp,
      ...(message.attachments ? { attachments: message.attachments.slice(0, 24).map((attachment) => ({
        id: attachment.id,
        name: String(attachment.name || 'attachment').slice(0, 240),
        kind: attachment.kind,
        type: String(attachment.type || 'application/octet-stream').slice(0, 120),
        size: Number(attachment.size) || 0,
        ...(attachment.path ? { path: attachment.path } : {}),
        ...(attachment.width ? { width: attachment.width } : {}),
        ...(attachment.height ? { height: attachment.height } : {}),
        ...(attachment.lines ? { lines: attachment.lines } : {}),
        ...(attachment.createdAt ? { createdAt: attachment.createdAt } : {}),
        ...(attachment.text ? { text: String(attachment.text).slice(0, 128_000) } : {}),
        ...(attachment.error ? { error: String(attachment.error).slice(0, 500) } : {}),
      })) } : {}),
      ...(message.stats ? { stats: message.stats } : {}),
      ...(message.error ? { error: String(message.error).slice(0, 2000) } : {}),
      ...(message.stopped ? { stopped: true } : {}),
      ...(message.modelId ? { modelId: message.modelId } : {}),
      ...(message.providerId ? { providerId: message.providerId } : {}),
      ...(message.ungrounded ? { ungrounded: true } : {}),
      ...(Array.isArray(message.readPages) && message.readPages.length
        ? { readPages: message.readPages.map(Number).filter((page) => Number.isFinite(page) && page > 0).slice(0, 200) }
        : {}),
    }
  }) : []
  const conversation = {
    id,
    title: String(input.title || existing?.title || 'New conversation').slice(0, 180),
    createdAt: existing?.createdAt || input.createdAt || timestamp,
    updatedAt: timestamp,
    kind: input.kind || existing?.kind || 'chat',
    providerId: input.providerId ?? existing?.providerId ?? null,
    modelId: input.modelId ?? existing?.modelId ?? null,
    projectPath: input.projectPath ?? existing?.projectPath ?? null,
    favourite: Boolean(input.favourite ?? existing?.favourite),
    folder: input.folder ?? existing?.folder ?? null,
    sourceIds: Array.isArray(input.sourceIds) ? input.sourceIds : (existing?.sourceIds || []),
    systemPrompt: String(input.systemPrompt ?? existing?.systemPrompt ?? '').slice(0, 20_000),
    messages,
  }
  await writeJsonAtomic(conversationFile(id), conversation)
  const summaries = await readIndex()
  await saveIndex([summaryOf(conversation), ...summaries.filter((s) => s.id !== id)])
  return summaryOf(conversation)
}

export async function renameConversation(id, title) {
  const conversation = await getConversation(id)
  if (!conversation) throw new Error('Conversation not found.')
  conversation.title = String(title || '').trim().slice(0, 180) || conversation.title
  conversation.updatedAt = now()
  await writeJsonAtomic(conversationFile(id), conversation)
  const summaries = await readIndex()
  await saveIndex([summaryOf(conversation), ...summaries.filter((s) => s.id !== id)])
  return summaryOf(conversation)
}

export async function deleteConversation(id) {
  await fs.unlink(conversationFile(id)).catch(() => {})
  const summaries = await readIndex()
  await saveIndex(summaries.filter((s) => s.id !== id))
  return { deleted: true }
}

export async function clearConversations() {
  const summaries = await readIndex()
  for (const summary of summaries) {
    await fs.unlink(conversationFile(summary.id)).catch(() => {})
  }
  indexCache = []
  await saveIndex([])
  return { cleared: summaries.length }
}

export async function searchConversations(query) {
  const term = String(query || '').trim().toLowerCase()
  if (!term) return await listConversations()
  const results = []
  for (const summary of await readIndex()) {
    const conversation = await getConversation(summary.id)
    if (!conversation) continue
    const titleMatch = String(conversation.title || '').toLowerCase().includes(term)
    let snippet = ''
    if (!titleMatch) {
      for (const message of conversation.messages || []) {
        const content = String(message.content || '')
        const idx = content.toLowerCase().indexOf(term)
        if (idx >= 0) {
          snippet = content.slice(Math.max(0, idx - 50), idx + term.length + 90).replace(/\s+/g, ' ')
          break
        }
      }
    }
    if (titleMatch || snippet) results.push({ ...summary, snippet })
  }
  return results
}

