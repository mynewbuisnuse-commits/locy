// LOCY — this app was made by Abalayla (Ammar)
import { EventEmitter } from 'node:events'
import path from 'node:path'
import { promises as fs } from 'node:fs'
import crypto from 'node:crypto'
import { readSettings } from './store.js'
import { resolveProvider, ensureVisionProvider, activeLocalLlama, activeVisionLlama } from './runtimes.js'
import { CLOUD_PROVIDER_ID, cloudAvailable, cloudComplete } from './cloud.js'
import { filePath } from './paths.js'
import { tidyAnswer, ADAPTIVE_LANGUAGE_RULE, ENGLISH_ONLY_RULE, ENGLISH_ONLY_RETRY, ENGLISH_ONLY_FALLBACK, hasArabicScript } from './answering.js'
import { compactMessages, buildContinuation, ContinuationGate, estimateTokens, promptTokenEstimate } from './compact.js'

const inferenceEvents = new EventEmitter()

const active = new Map()
const MAX_IMAGES = 4
const MAX_IMAGE_BYTES = 20 * 1024 * 1024

let journalRecord = null
let journalWriteAt = 0
let journalWriteChain = Promise.resolve()

function journalPath() {
  return filePath('inference-journal.json')
}

async function loadJournalRecord() {
  if (journalRecord) return journalRecord
  try {
    const parsed = JSON.parse(await fs.readFile(journalPath(), 'utf8'))
    if (parsed && typeof parsed === 'object' && parsed.requestId) journalRecord = parsed
  } catch {
    journalRecord = null
  }
  return journalRecord
}

function publicJournal() {
  if (!journalRecord) return null
  const running = journalRecord.status === 'running'
  return { ...journalRecord, busy: running && active.has(journalRecord.requestId) }
}

function persistJournal() {
  const record = journalRecord
  if (!record) return journalWriteChain
  try {
    const file = journalPath()
    journalWriteChain = journalWriteChain.then(async () => {
      if (journalRecord !== record) return
      await fs.mkdir(path.dirname(file), { recursive: true })
      const temp = `${file}.tmp`
      await fs.writeFile(temp, JSON.stringify(record, null, 2), 'utf8')
      await fs.rename(temp, file)
    }).catch(() => {})
  } catch {
  }
  return journalWriteChain
}

function beginInferenceJournal(payload, requestId) {
  journalRecord = {
    requestId,
    conversationId: String(payload?.conversationId || ''),
    assistantId: String(payload?.assistantId || ''),
    providerId: String(payload?.providerId || ''),
    modelId: String(payload?.modelId || payload?.model || ''),
    model: String(payload?.modelId || payload?.model || ''),
    maxTokens: Number(payload?.maxTokens) || null,
    status: 'running',
    text: '',
    reasoning: '',
    error: null,
    startedAt: Date.now(),
    updatedAt: Date.now(),
  }
  journalWriteAt = 0
  void persistJournal()
}

function touchInferenceJournal(requestId, patch, options = {}) {
  if (!journalRecord || journalRecord.requestId !== requestId) return
  Object.assign(journalRecord, patch, { updatedAt: Date.now() })
  const now = Date.now()
  if (!options.force && now - journalWriteAt < 750) return
  journalWriteAt = now
  void persistJournal()
}

export async function readInferenceJournal() {
  await loadJournalRecord()
  return publicJournal()
}

export async function ackInferenceJournal(requestId) {
  const id = typeof requestId === 'string' ? requestId : requestId?.requestId
  if (!id) return { cleared: false }
  const record = await loadJournalRecord()
  if (!record || record.requestId !== id) return { cleared: false }
  journalRecord = null
  await journalWriteChain.catch(() => {})
  try {
    await fs.rm(journalPath(), { force: true })
  } catch {
  }
  return { cleared: true }
}

function languageInstruction(language) {
  if (!language || language === 'auto') return ADAPTIVE_LANGUAGE_RULE
  const labels = {
    en: 'English',
    'en-GB': 'English (United Kingdom)',
    ar: 'Arabic',
    zh: 'Simplified Chinese',
    es: 'Spanish',
    fr: 'French',
    de: 'German',
    ja: 'Japanese',
    pt: 'Portuguese',
  }
  const label = labels[language] || language
  return `Respond in ${label} unless the user explicitly requests another language.`
}

function textFromContent(content) {
  if (typeof content === 'string') return content
  if (Array.isArray(content)) {
    return content.map((part) => {
      if (typeof part === 'string') return part
      if (part?.type === 'text') return part.text || ''
      return ''
    }).join('\n')
  }
  return ''
}

async function buildMessages(payload) {
  const settings = readSettings()
  const englishOnly = Boolean(settings.locale?.englishOnly) && payload.providerId !== CLOUD_PROVIDER_ID
  const systemParts = []
  if (settings.model.systemPrompt?.trim()) systemParts.push(settings.model.systemPrompt.trim())
  if (payload.systemPrompt?.trim()) systemParts.push(String(payload.systemPrompt).trim().slice(0, 20_000))
  if (!englishOnly) {
    const language = languageInstruction(settings.locale.responseLanguage)
    if (language) systemParts.push(language)
  }
  if (payload.extraContext?.trim()) systemParts.push(String(payload.extraContext).trim().slice(0, 200_000))
  const lastUserMessage = Array.isArray(payload.messages)
    ? [...payload.messages].reverse().find((message) => message?.role === 'user')
    : null
  if (lastUserMessage && looksIncompleteCode(textFromContent(lastUserMessage.content))) {
    systemParts.push(englishOnly
      ? 'The user sent incomplete code. Continue the code from where it stopped without repeating what they already wrote.'
      : 'المستخدم أرسل كودًا غير مكتمل. أكمل الكود من حيث توقف، من غير ما تعيد اللي كتبه.')
  }
  if (englishOnly) systemParts.push(ENGLISH_ONLY_RULE)
  const messages = []
  if (systemParts.length) messages.push({ role: 'system', content: systemParts.join('\n\n') })

  const source = Array.isArray(payload.messages) ? payload.messages.slice(-100) : []
  let imageBudget = MAX_IMAGES
  const attachmentsRoot = path.resolve(filePath('attachments'))

  for (let index = source.length - 1; index >= 0; index -= 1) {
    const message = source[index]
    if (!message || !['user', 'assistant', 'system'].includes(message.role)) continue
    let text = textFromContent(message.content).slice(0, 500_000)
    const attachments = Array.isArray(message.attachments) ? message.attachments : []
    const textAttachments = []
    for (const attachment of attachments) {
      if (!attachment) continue
      if (attachment.kind === 'image' || attachment.type?.startsWith('image/')) {
        continue
      }
      if (attachment.text) {
        const content = String(attachment.text).slice(0, 160_000)
        textAttachments.push(`File: ${attachment.name || 'attachment'}\n\`\`\`\n${content}\n\`\`\``)
      }
    }
    if (textAttachments.length) {
      text = `${text}\n\n<attached_files>\n${textAttachments.join('\n\n')}\n</attached_files>`
    }
    const images = []
    for (const attachment of attachments) {
      if (imageBudget <= 0) break
      if (!(attachment.kind === 'image' || attachment.type?.startsWith('image/'))) continue
      if (!attachment.path) continue
      const resolved = path.resolve(attachment.path)
      if (!resolved.startsWith(attachmentsRoot + path.sep)) continue
      try {
        const stat = await fs.stat(resolved)
        if (!stat.isFile() || stat.size > MAX_IMAGE_BYTES) continue
        const data = await fs.readFile(resolved)
        const mime = attachment.type || 'image/png'
        images.push({ type: 'image_url', image_url: { url: `data:${mime};base64,${data.toString('base64')}` } })
        imageBudget -= 1
      } catch {
      }
    }
    if (images.length) {
      messages.push({
        role: message.role,
        content: [{ type: 'text', text: text || 'Analyze the attached image.' }, ...images],
      })
    } else {
      if (!text.trim() && message.role !== 'assistant') continue
      messages.push({ role: message.role, content: text })
    }
  }
  const leadingSystem = messages[0]?.role === 'system' ? messages[0] : null
  const rest = messages.filter((m) => m !== leadingSystem).reverse()
  return leadingSystem ? [leadingSystem, ...rest] : rest
}

const VISION_INSTRUCTION = [
  'You are the eyes of another assistant. Describe the attached image precisely and objectively.',
  'Include visible text (quote it exactly), objects, people, setting, colors, and the relationships between things.',
  'Do not answer the user question and do not speculate. Only report what is visible.',
  'Write a compact, information-dense description. If there is no image, say so.',
].join(' ')

async function fetchVisionDescription(messages, visionProvider, signal = null) {
  const model = visionProvider.models[0]
  const controller = new AbortController()
  const onAbort = () => controller.abort()
  if (signal?.aborted) controller.abort()
  else signal?.addEventListener('abort', onAbort, { once: true })
  const timer = setTimeout(() => controller.abort(), 120_000)
  let response
  try {
    response = await fetch(`${String(visionProvider.baseUrl).replace(/\/+$/, '')}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        model: model.id,
        messages: [
          { role: 'system', content: VISION_INSTRUCTION },
          ...messages.map((message) => ({
            role: message.role,
            content: Array.isArray(message.content)
              ? message.content.filter((part) => part?.type === 'text' || part?.type === 'image_url')
              : message.content,
          })),
        ],
        temperature: 0.2,
        top_p: 0.8,
        max_tokens: 384,
        stream: false,
      }),
    })
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', onAbort)
  }
  if (!response.ok) throw new Error(`VISION_DESCRIBE_FAILED (${response.status})`)
  let description = ''
  try {
    const result = await response.json()
    description = tidyAnswer(String(result?.choices?.[0]?.message?.content || '').trim())
  } catch {
    throw new Error('VISION_DESCRIBE_FAILED')
  }
  if (!description) throw new Error('VISION_DESCRIBE_EMPTY')
  return description
}

async function describeImagesForTextModel(messages, visionProvider, signal = null) {
  const description = await fetchVisionDescription(messages, visionProvider, signal)
  const caption = `[Image description from the vision model: ${description}]`
  return messages.map((message) => {
    if (!Array.isArray(message.content) || !message.content.some((part) => part?.type === 'image_url')) return message
    const content = []
    let inserted = false
    for (const part of message.content) {
      if (part?.type === 'image_url') {
        if (!inserted) {
          content.push({ type: 'text', text: caption })
          inserted = true
        }
        continue
      }
      content.push(part)
    }
    return { ...message, content }
  })
}

function looksIncompleteCode(text) {
  if (!text || text.length < 40) return false
  const fences = (text.match(/```/g) || []).length
  if (fences % 2 === 1) return true
  const codeLike = /```|^\s*(def|class|import|from|function|const|let|var)\s/m.test(text) || /\blambda\b|=>/.test(text)
  if (!codeLike) return false
  const delta = (open, close) => text.split(open).length - text.split(close).length
  if (delta('{', '}') > 0 || delta('[', ']') > 0 || delta('(', ')') > 0) return true
  const tail = text.trimEnd().slice(-1)
  return [',', ':', '=', '+', '-', '*', '/', '(', '[', '{'].includes(tail)
}

function explainError(error) {
  const message = String(error?.message || error)
  if (/abort|aborted/i.test(message)) return null
  if (/ENOTFOUND|EAI_AGAIN|fetch failed|ECONNREFUSED|ECONNRESET|socket|network/i.test(message)) {
    return 'The local runtime stopped responding. Confirm that it is running and that the endpoint is correct.'
  }
  if (/401|403/.test(message)) return 'The runtime rejected this request. Check its authentication configuration.'
  if (/404/.test(message)) return 'The selected model is no longer available in this runtime. Choose another model or reload it.'
  if (/context|too many tokens|length/i.test(message)) return 'The prompt exceeds this model\'s context window. Remove an attachment or clear older messages.'
  if (/memory|out of memory|OOM/i.test(message)) return 'The runtime ran out of memory. Try a smaller quantization or reduce the context size.'
  if (/^VISION_/i.test(message)) return message.match(/^VISION_[A-Z_]+/i)?.[0]?.toUpperCase() || 'VISION_FAILED'
  if (/image input is not supported|mmproj|multimodal|does not support (image|vision)|image.*not.*(support|accept)/i.test(message)) {
    return 'VISION_NOT_SUPPORTED'
  }
  return message || 'The generation failed for an unknown reason.'
}

function send(sender, payload) {
  try {
    sender.send('inference:event', payload)
  } catch {
  }
}

async function runRequest({ sender, requestId, payload }) {
  const controller = new AbortController()
  const settings = readSettings()
  const startedAt = Date.now()
  let firstTokenAt = null
  let lastActivity = Date.now()
  let idleTimer = null
  let completed = false
  let combined = ''
  let reasoning = ''
  const request = { controller, sender, requestId, stopped: false, type: payload.mode || 'chat' }
  active.set(requestId, request)

  const resetIdle = () => {
    lastActivity = Date.now()
    clearTimeout(idleTimer)
    idleTimer = setTimeout(() => {
      if (active.has(requestId)) {
        request.timeout = true
        controller.abort()
      }
    }, Math.max(30_000, (settings.advanced.requestTimeout || 240) * 1000))
  }

  try {
    let messages = await buildMessages(payload)
    if (!messages.some((m) => m.role === 'user')) throw new Error('A user message is required.')
    const attachedImages = messages.some((m) => Array.isArray(m.content) && m.content.some((p) => p.type === 'image_url'))
    const usedVision = attachedImages && payload.providerId === 'llamacpp'
    let hasImages = attachedImages
    let provider
    let model
    if (usedVision) {
      try {
        const vision = await ensureVisionProvider()
        if (request.stopped || controller.signal.aborted) throw new Error('aborted')
        messages = await describeImagesForTextModel(messages, vision, controller.signal)
        if (request.stopped || controller.signal.aborted) throw new Error('aborted')
        hasImages = false
      } catch (visionError) {
        if (request.stopped || controller.signal.aborted) throw visionError
        const raw = String(visionError?.message || visionError)
        throw new Error(/^VISION_/.test(raw) ? raw : 'VISION_START_FAILED')
      }
    }
    provider = await resolveProvider(payload.providerId)
    model = provider.models.find((m) => m.id === payload.modelId || m.id === payload.model)
    if (!model) throw new Error('The selected model is no longer available in this runtime.')
    const englishOnly = Boolean(settings.locale?.englishOnly) && provider.id !== CLOUD_PROVIDER_ID
    const endpoint = `${provider.baseUrl}/v1/chat/completions`
    const temperature = Math.max(0, Math.min(2, Number(payload.temperature ?? settings.model.temperature)))
    const topP = Math.max(0.05, Math.min(1, Number(payload.topP ?? settings.model.topP)))
    const maxTokens = Math.max(64, Math.min(131_072, Number(payload.maxTokens ?? settings.model.maxTokens)))
    const contextWindow = hasImages
      ? (activeVisionLlama()?.plan?.contextLength || 4096)
      : (activeLocalLlama()?.plan?.contextLength || Number(settings.hardware.contextLength) || 4096)
    const replyTokens = provider.id === 'llamacpp'
      ? Math.max(64, Math.min(maxTokens, Math.floor(contextWindow * 0.35)))
      : maxTokens
    const baseMessages = messages
    if (provider.id === 'llamacpp') messages = compactMessages(baseMessages, { contextTokens: contextWindow, replyTokens })
    send(sender, {
      requestId,
      type: 'start',
      provider: provider.name,
      providerId: provider.id,
      model: model.id,
      vision: usedVision,
    })
    resetIdle()

    const streamRound = async (gate = null, roundTokens = replyTokens) => {
      const roundStartedAt = Date.now()
      const body = {
        model: model.id,
        messages,
        stream: true,
        temperature,
        top_p: topP,
        max_tokens: roundTokens,
      }
      if (provider.id === 'llamacpp') body.chat_template_kwargs = { enable_thinking: false }
      if (payload.stopSequences?.length) body.stop = payload.stopSequences.slice(0, 4)
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'text/event-stream',
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      })
      if (!response.ok) {
        const text = await response.text().catch(() => '')
        let detail = text
        try {
          const parsed = JSON.parse(text)
          detail = parsed.error?.message || parsed.error || text
        } catch {
        }
        if (hasImages && /image|mmproj|multimodal|vision/i.test(String(detail))) {
          throw new Error('VISION_NOT_SUPPORTED')
        }
        throw new Error(`Runtime error ${response.status}: ${String(detail).slice(0, 400)}`)
      }
      if (!response.body) throw new Error('The runtime returned an empty response stream.')
      const reader = response.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ''
      let segment = ''
      let roundReasoning = ''
      let usage = null
      let finishReason = null
      let firstTokenAt = null

      const emit = (text) => {
        if (!text) return
        if (!firstTokenAt) firstTokenAt = Date.now()
        segment += text
        combined += text
        touchInferenceJournal(requestId, { text: combined })
        send(sender, { requestId, type: 'delta', delta: text })
      }

      const handleData = (data) => {
        if (!data || data === '[DONE]') return
        let json
        try {
          json = JSON.parse(data)
        } catch {
          return
        }
        if (json.usage) {
          usage = {
            promptTokens: json.usage.prompt_tokens ?? usage?.promptTokens ?? null,
            completionTokens: json.usage.completion_tokens ?? usage?.completionTokens ?? null,
            totalTokens: json.usage.total_tokens ?? usage?.totalTokens ?? null,
          }
        }
        const choice = json.choices?.[0]
        if (!choice) return
        if (choice.finish_reason) finishReason = choice.finish_reason
        const delta = choice.delta || {}
        const reasoningDelta = delta.reasoning_content || delta.reasoning
        if (typeof reasoningDelta === 'string' && reasoningDelta) {
          roundReasoning += reasoningDelta
          reasoning += reasoningDelta
          touchInferenceJournal(requestId, { reasoning })
          send(sender, { requestId, type: 'reasoning', delta: reasoningDelta })
        }
        let text = ''
        if (typeof delta.content === 'string') text = delta.content
        else if (Array.isArray(delta.content)) {
          text = delta.content.map((part) => typeof part === 'string' ? part : part?.text || '').join('')
        } else if (typeof choice.text === 'string') {
          text = choice.text
        }
        if (englishOnly && text && hasArabicScript(text)) {
          try { void reader.cancel() } catch {  }
          const violation = new Error('ENGLISH_ONLY_VIOLATION')
          violation.code = 'ENGLISH_ONLY_VIOLATION'
          throw violation
        }
        if (gate && text) text = gate.push(text)
        emit(text)
      }

      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        resetIdle()
        buffer += decoder.decode(value, { stream: true })
        const parts = buffer.split(/\r?\n/)
        buffer = parts.pop() || ''
        for (const line of parts) {
          const trimmed = line.trim()
          if (!trimmed.startsWith('data:')) continue
          handleData(trimmed.slice(5).trim())
        }
      }
      buffer += decoder.decode()
      if (buffer.trim().startsWith('data:')) handleData(buffer.trim().slice(5).trim())
      if (gate) emit(gate.flush())

      return { content: segment, reasoning: roundReasoning, usage, firstTokenAt, roundStartedAt, finishReason }
    }

    const rounds = []
    const capTokens = Math.max(64, Math.min(maxTokens, replyTokens))
    const writtenSoFar = () => rounds.map((entry) => entry.content).filter(Boolean).join('')
    const spentTokens = () => rounds.reduce((sum, entry) => sum + (entry.usage?.completionTokens || estimateTokens(entry.content)), 0)
    const maxRounds = 4
    let englishRetries = 0
    let englishFallback = false
    for (let round = 0; round < maxRounds; round += 1) {
      const left = capTokens - spentTokens()
      if (round > 0 && left < 48) break
      const continuing = round > 0
      const gate = continuing ? new ContinuationGate(writtenSoFar()) : null
      let result
      try {
        result = await streamRound(gate, round === 0 ? capTokens : left)
      } catch (error) {
        if (englishOnly && error?.code === 'ENGLISH_ONLY_VIOLATION' && !request.stopped) {
          rounds.length = 0
          combined = ''
          reasoning = ''
          send(sender, { requestId, type: 'replace', content: '' })
          if (englishRetries >= 2) {
            englishFallback = true
            break
          }
          englishRetries += 1
          const reminder = englishRetries > 1 ? `${ENGLISH_ONLY_RETRY}\n\n${ENGLISH_ONLY_RULE}` : ENGLISH_ONLY_RETRY
          let reminded = baseMessages.map((message) => message.role === 'system'
            ? { ...message, content: `${message.content}\n\n${reminder}` }
            : message)
          if (!reminded.some((message) => message.role === 'system')) reminded = [{ role: 'system', content: reminder }, ...reminded]
          messages = provider.id === 'llamacpp'
            ? compactMessages(reminded, { contextTokens: contextWindow, replyTokens })
            : reminded
          round = -1
          continue
        }
        throw error
      }
      rounds.push(result)
      if (gate?.restarted || !result.content.trim()) break
      const cutOff = provider.id === 'llamacpp' && result.finishReason === 'length' && !request.stopped
      if (!cutOff || round + 1 >= maxRounds || capTokens - spentTokens() < 48) break
      send(sender, { requestId, type: 'notice' })
      messages = buildContinuation(baseMessages, writtenSoFar(), {
        contextTokens: contextWindow,
        replyTokens: Math.max(48, capTokens - spentTokens()),
        final: round + 2 >= maxRounds,
      })
    }

    const joined = rounds.map((entry) => entry.content).filter(Boolean).join('')
    const content = englishFallback ? ENGLISH_ONLY_FALLBACK : joined
    const lastUser = [...(payload.messages || [])].reverse().find((message) => message?.role === 'user')
    const cleaned = tidyAnswer(content, String(lastUser?.content || ''))
    const promptTokens = rounds.reduce((sum, entry) => sum + (entry.usage?.promptTokens || 0), 0) || promptTokenEstimate(messages)
    const completionTokens = rounds.reduce((sum, entry) => sum + (entry.usage?.completionTokens || 0), 0) || estimateTokens(content)
    const durationMs = Date.now() - startedAt
    const firstTokenAt = rounds.find((entry) => entry.firstTokenAt)?.firstTokenAt || null
    const streamSeconds = Math.max(0.001, (Date.now() - (firstTokenAt || startedAt)) / 1000)
    const stats = {
      promptTokens,
      completionTokens,
      totalTokens: rounds.reduce((sum, entry) => sum + (entry.usage?.totalTokens || 0), 0) || promptTokens + completionTokens,
      estimated: rounds.every((entry) => !entry.usage?.completionTokens),
      tokensPerSecond: completionTokens / streamSeconds,
      timeToFirstTokenMs: firstTokenAt ? firstTokenAt - startedAt : null,
      durationMs,
    }
    completed = true
    touchInferenceJournal(requestId, { status: 'done', text: cleaned, reasoning, error: null }, { force: true })
    send(sender, { requestId, type: 'done', content: cleaned, reasoning, stats, model: model.id, providerId: provider.id })
  } catch (error) {
    const aborted = error?.name === 'AbortError'
    if (aborted && (request.stopped || request.timeout)) {
      const message = request.timeout ? 'Generation stopped after the runtime stopped responding.' : 'Generation stopped.'
      touchInferenceJournal(requestId, { status: 'stopped', text: combined, reasoning, error: request.timeout ? message : null }, { force: true })
      send(sender, {
        requestId,
        type: 'stopped',
        timeout: Boolean(request.timeout),
        message,
        content: combined,
        reasoning,
        durationMs: Date.now() - startedAt,
      })
    } else {
      const message = explainError(error) || 'The generation failed.'
      touchInferenceJournal(requestId, { status: 'error', text: combined, reasoning, error: message }, { force: true })
      send(sender, { requestId, type: 'error', message, raw: String(error?.message || error), content: combined, reasoning })
    }
  } finally {
    clearTimeout(idleTimer)
    active.delete(requestId)
    if (journalRecord?.requestId === requestId && journalRecord.status === 'running') {
      touchInferenceJournal(requestId, { status: 'stopped', text: combined, reasoning }, { force: true })
    }
    if (settings.privacy.logPrompts && payload.messages?.length) {
      const lastUser = [...payload.messages].reverse().find((m) => m.role === 'user')
      inferenceEvents.emit('prompt-log', {
        at: new Date().toISOString(),
        requestId,
        model: payload.modelId,
        preview: String(lastUser?.content || '').slice(0, 400),
      })
    }
    void completed
    void lastActivity
  }
}

export async function completeText(payload = {}, options = {}) {
  const settings = readSettings()
  const systemPromptText = String(payload.systemPrompt || '')
  if (!systemPromptText.includes('no reasoning or think block')) {
    payload = { ...payload, systemPrompt: systemPromptText + '\nWrite the final answer directly, with no reasoning or think block.' }
  }
  if (payload.providerId === CLOUD_PROVIDER_ID) {
    if (!cloudAvailable()) throw new Error('Cloud is not connected. Add a cloud key or switch this session to this device.')
    return await cloudComplete({
      systemPrompt: payload.systemPrompt,
      messages: payload.messages,
      temperature: payload.temperature ?? 0.3,
      topP: payload.topP ?? 0.9,
      maxTokens: payload.maxTokens ?? 1500,
      signal: options.signal,
      responseFormat: payload.responseFormat,
    })
  }
  const provider = await resolveProvider(payload.providerId)
  const model = provider.models.find((m) => m.id === payload.modelId || m.id === payload.model)
  if (!model) throw new Error('The selected model is no longer available in this runtime.')
  const englishOnly = Boolean(settings.locale?.englishOnly) && provider.id !== CLOUD_PROVIDER_ID
  const contextWindow = provider.id === 'llamacpp'
    ? (activeLocalLlama()?.plan?.contextLength || Number(settings.hardware.contextLength) || 4096)
    : Number(settings.hardware.contextLength) || 8192
  const rawMax = Math.max(64, Math.min(8192, Number(payload.maxTokens ?? 1500)))
  const reserved = provider.id === 'llamacpp' ? Math.max(64, Math.floor(contextWindow * 0.3)) : Math.min(rawMax, 8192)
  const sentMax = provider.id === 'llamacpp' ? Math.min(rawMax, reserved) : rawMax
  const budget = Math.max(800, contextWindow - reserved)
  const messagesRaw = []
  const systemPrompt = String(payload.systemPrompt || '').slice(0, 18_000).trim()
  if (systemPrompt || englishOnly) {
    messagesRaw.push({ role: 'system', content: englishOnly ? [systemPrompt, ENGLISH_ONLY_RULE].filter(Boolean).join('\n\n') : systemPrompt })
  }
  for (const message of Array.isArray(payload.messages) ? payload.messages : []) {
    if (!message || !['user', 'assistant', 'system'].includes(message.role)) continue
    let content = textFromContent(message.content).slice(0, 200_000)
    if (englishOnly && message.role === 'system') content = [content.trim(), ENGLISH_ONLY_RULE].filter(Boolean).join('\n\n')
    messagesRaw.push({ role: message.role, content })
  }
  if (!messagesRaw.some((m) => m.role === 'user')) throw new Error('A user message is required.')
  const controller = new AbortController()
  const parentSignal = options.signal || null
  const onAbort = () => controller.abort()
  if (parentSignal?.aborted) controller.abort()
  else parentSignal?.addEventListener('abort', onAbort, { once: true })
  const timer = setTimeout(() => controller.abort(), Math.max(60_000, (settings.advanced?.requestTimeout || 240) * 1000))
  try {
    const englishAttempts = englishOnly ? 3 : 1
    for (let attempt = 0; attempt < englishAttempts; attempt += 1) {
      const prepared = attempt === 0
        ? messagesRaw
        : messagesRaw.map((message) => message.role === 'system'
          ? { ...message, content: `${message.content}\n\n${ENGLISH_ONLY_RETRY}\n\n${ENGLISH_ONLY_RULE}` }
          : message)
      const messages = provider.id === 'llamacpp'
        ? compactMessages(prepared, { contextTokens: contextWindow, replyTokens: reserved })
        : prepared
      if (!englishOnly && typeof options.onToken === 'function') {
        const streamResponse = await fetch(`${provider.baseUrl}/v1/chat/completions`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
          signal: controller.signal,
          body: JSON.stringify({
            model: model.id,
            messages,
            stream: true,
            temperature: Math.max(0, Math.min(2, Number(payload.temperature ?? 0.3))),
            top_p: Math.max(0.05, Math.min(1, Number(payload.topP ?? 0.9))),
            max_tokens: sentMax,
            ...(provider.id === 'llamacpp' ? { chat_template_kwargs: { enable_thinking: false } } : {}),
            ...(payload.responseFormat ? { response_format: payload.responseFormat } : {}),
          }),
        })
        if (!streamResponse.ok) {
          const text = await streamResponse.text().catch(() => '')
          throw new Error(`Runtime error ${streamResponse.status}: ${String(text).slice(0, 300)}`)
        }
        if (!streamResponse.body) throw new Error('The runtime returned an empty response stream.')
        const reader = streamResponse.body.getReader()
        const decoder = new TextDecoder()
        let buffer = ''
        let accumulated = ''
        const consume = (data) => {
          if (!data || data === '[DONE]') return
          let json
          try { json = JSON.parse(data) } catch { return }
          const choice = json.choices?.[0]
          const delta = choice?.delta || {}
          const reasoningDelta = delta.reasoning_content || delta.reasoning
          if (typeof reasoningDelta === 'string' && reasoningDelta && typeof options.onReasoning === 'function') {
            try { options.onReasoning(reasoningDelta) } catch {  }
          }
          let piece = ''
          if (typeof delta.content === 'string') piece = delta.content
          else if (Array.isArray(delta.content)) piece = delta.content.map((part) => typeof part === 'string' ? part : part?.text || '').join('')
          else if (typeof choice?.text === 'string') piece = choice.text
          if (!piece) return
          accumulated += piece
          try { options.onToken(accumulated) } catch {  }
        }
        while (true) {
          const { done, value } = await reader.read()
          if (done) break
          buffer += decoder.decode(value, { stream: true })
          const parts = buffer.split(/\r?\n/)
          buffer = parts.pop() || ''
          for (const line of parts) {
            const trimmed = line.trim()
            if (trimmed.startsWith('data:')) consume(trimmed.slice(5).trim())
          }
        }
        buffer += decoder.decode()
        if (buffer.trim().startsWith('data:')) consume(buffer.trim().slice(5).trim())
        return accumulated.trim()
      }
      const response = await fetch(`${provider.baseUrl}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          model: model.id,
          messages,
          stream: false,
          temperature: Math.max(0, Math.min(2, Number(payload.temperature ?? 0.3))),
          top_p: Math.max(0.05, Math.min(1, Number(payload.topP ?? 0.9))),
          max_tokens: sentMax,
          ...(provider.id === 'llamacpp' ? { chat_template_kwargs: { enable_thinking: false } } : {}),
          ...(payload.responseFormat ? { response_format: payload.responseFormat } : {}),
        }),
      })
      if (!response.ok) {
        const text = await response.text().catch(() => '')
        throw new Error(`Runtime error ${response.status}: ${String(text).slice(0, 300)}`)
      }
      const json = await response.json().catch(() => ({}))
      const message = json?.choices?.[0]?.message || {}
      const messageReasoning = message.reasoning_content || message.reasoning
      if (typeof messageReasoning === 'string' && messageReasoning && typeof options.onReasoning === 'function') {
        try { options.onReasoning(messageReasoning) } catch {  }
      }
      const text = String(message.content || '').trim()
      if (!englishOnly || !hasArabicScript(text)) {
        if (englishOnly && text && typeof options.onToken === 'function') {
          try { options.onToken(text) } catch {  }
        }
        return text
      }
    }
    return ENGLISH_ONLY_FALLBACK
  } finally {
    clearTimeout(timer)
    parentSignal?.removeEventListener('abort', onAbort)
  }
}

export function startInference(sender, payload) {
  const requestId = payload?.requestId || crypto.randomUUID()
  if (!payload?.providerId || !payload?.modelId) {
    throw new Error('A runtime provider and model are required.')
  }
  if (active.has(requestId)) throw new Error('Duplicate generation request.')
  beginInferenceJournal(payload, requestId)
  runRequest({ sender, requestId, payload })
  return { requestId }
}

export function stopInference(requestId, options = {}) {
  const request = active.get(requestId)
  if (!request) return { stopped: false }
  request.stopped = true
  if (options?.timeout) request.timeout = true
  try {
    request.controller.abort()
  } catch {
  }
  return { stopped: true }
}

export function stopAllInference() {
  for (const request of active.values()) {
    request.stopped = true
    try {
      request.controller.abort()
    } catch {
    }
  }
  active.clear()
}

