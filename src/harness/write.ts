// LOCY — this app was made by Abalayla (Ammar)

import type { HarnessDeps } from './types';
import { answerPrompt } from './prompts';
import { CancelledError } from './read'

export async function continueIfTruncated(
  deps: Pick<HarnessDeps, 'complete' | 'isCancelled'>,
  request: { system: string; user: string; maxTokens: number; temperature?: number },
  text: string,
  options: { expectChars?: number; maxRounds?: number } = {},
): Promise<string> {
  const expect = Number(options.expectChars) || 0
  const maxRounds = Math.max(1, options.maxRounds ?? 2)
  let out = text
  for (let round = 0; round < maxRounds; round += 1) {
    const trimmed = out.trim()
    if (deps.isCancelled()) break
    // A trailing citation like "(p. 116)" or a closing "**" hides the final full stop.
    // Strip those wrappers before judging whether the answer actually ended cleanly,
    // otherwise a finished part is "continued" into a paraphrase of itself.
    // A bare "(30)" and "(Page 6)" are page citations too; missing them made a finished
    // part look unfinished and the model re-taught the whole part as a duplicate.
    const tail = trimmed
      .replace(/(?:\s*\((?:pp?\.?|pages?)?\s*\d+(?:\s*[-–—,]\s*\d+)?\)\s*)+$/i, '')
      .replace(/[\s*_`'""')\]]+$/, '')
    const endedCleanly = /[.!?…)][*_'"”’]*$/.test(tail)
    const tooShort = expect > 0 && trimmed.length < expect
    if (!tooShort) {
      if (trimmed.length < 200) break
      if (endedCleanly) break
    }
    // A clean full stop is not proof the model finished the pages: a local model often
    // writes one tidy paragraph and stops. If the answer is far shorter than the pages it
    // was given, make it keep teaching the rest - a deterministic second pass, not a prompt trick.
    const hint = tooShort
      ? 'You stopped early and left most of the pages untaught. Teach the remaining ideas from the pages now, in the same style and depth, without repeating anything already written.'
      : 'Continue the answer EXACTLY where it stopped — do not repeat anything already written.'
    const more = String(await deps.complete({
      ...request,
      maxTokens: 1200,
      user: `${request.user}\n\n${hint} Continue from:\n...${trimmed.slice(-300)}`,
    }) ?? '').trim()
    if (!more) break
    if (out.includes(more) || trimmed.endsWith(more)) break
    const next = `${trimmed} ${more}`
    if (next.length <= out.length + 20) break
    out = next
  }
  return out
}

export async function writeAnswer(
  input: { book: string; student: string; pagesText: string; history: string; section?: string; local?: boolean },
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
