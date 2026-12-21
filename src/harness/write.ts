// LOCY — this app was made by Abalayla (Ammar)

import type { HarnessDeps } from './types';
import { answerPrompt } from './prompts';
import { CancelledError } from './read'

export async function continueIfTruncated(
  deps: Pick<HarnessDeps, 'complete' | 'isCancelled'>,
  request: { system: string; user: string; maxTokens: number; temperature?: number },
  text: string,
): Promise<string> {
  let out = text
  for (let round = 0; round < 2; round += 1) {
    const trimmed = out.trim()
    if (trimmed.length < 200) break
    if (/[.!?…]["”’'\*\]]?\s*$/.test(trimmed)) break
    if (deps.isCancelled()) break
    const more = String(await deps.complete({
      ...request,
      maxTokens: 1200,
      user: `${request.user}\n\nContinue the answer EXACTLY where it stopped — do not repeat anything already written. Continue from:\n...${trimmed.slice(-300)}`,
    }) ?? '').trim()
    if (!more) break
    out = `${trimmed} ${more}`
  }
  return out
}

export async function writeAnswer(
  input: { book: string; student: string; pagesText: string; history: string; section?: string },
  deps: Pick<HarnessDeps, 'complete' | 'isCancelled'>,
): Promise<string> {
  if (deps.isCancelled()) throw new CancelledError()
  const request = {
    system: 'You are Locy, answering a student from their book. You answer from the pages you are given and nothing else. Never describe the request or the section — teach directly.',
    user: answerPrompt(input),
    maxTokens: 1400,
    temperature: 0.3,
  }
  const first = String(await deps.complete(request) ?? '').trim()
  const hasCitation = (value: string) => /\((?:pp?\.?|pages?)\s*\d/i.test(value)
  if (first.length >= 40 && hasCitation(first)) return first
  if (deps.isCancelled()) throw new CancelledError()
  const retryHint = first.length < 40
    ? `Your last answer was only "${first}" — that is not an answer. Explain the idea from the pages, a few sentences.`
    : `Your last answer has no page citations. Rewrite THIS answer adding (p. N) after the claims each page supports, using only the pages given above:\n${first}`
  const retry = await deps.complete({
    ...request,
    temperature: 0.4,
    user: `${request.user}\n\n${retryHint}`,
  })
  const second = String(retry ?? '').trim()
  const score = (value: string) => (value.length >= 40 ? 2 : 0) + (hasCitation(value) ? 2 : 0) + Math.min(value.length, 200) / 200
  const chosen = score(second) > score(first) ? second : first
  return continueIfTruncated(deps, request, chosen)
}
