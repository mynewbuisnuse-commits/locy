// LOCY — this app was made by Abalayla (Ammar)
import { memo, type ReactNode, useMemo, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import hljs from 'highlight.js/lib/core'
import bash from 'highlight.js/lib/languages/bash'
import cpp from 'highlight.js/lib/languages/cpp'
import csharp from 'highlight.js/lib/languages/csharp'
import css from 'highlight.js/lib/languages/css'
import diff from 'highlight.js/lib/languages/diff'
import go from 'highlight.js/lib/languages/go'
import java from 'highlight.js/lib/languages/java'
import javascript from 'highlight.js/lib/languages/javascript'
import json from 'highlight.js/lib/languages/json'
import markdown from 'highlight.js/lib/languages/markdown'
import python from 'highlight.js/lib/languages/python'
import rust from 'highlight.js/lib/languages/rust'
import sql from 'highlight.js/lib/languages/sql'
import typescript from 'highlight.js/lib/languages/typescript'
import xml from 'highlight.js/lib/languages/xml'
import yaml from 'highlight.js/lib/languages/yaml'
import { Check, Copy } from 'lucide-react'
import remarkGfm from 'remark-gfm'
import { plainMath } from '@/lib/answering'
import { parseBlockquote } from '@/lib/markdown-blocks'
import { parseQuiz } from '@/lib/quiz'
import { QuizView } from '@/components/QuizView'
import { linkCitations, parseCitationHref } from '@/lib/citations'
import { bridge } from '@/lib/bridge'
import { t } from '@/lib/i18n'

hljs.registerLanguage('javascript', javascript)
hljs.registerLanguage('js', javascript)
hljs.registerLanguage('jsx', javascript)
hljs.registerLanguage('typescript', typescript)
hljs.registerLanguage('ts', typescript)
hljs.registerLanguage('tsx', typescript)
hljs.registerLanguage('python', python)
hljs.registerLanguage('py', python)
hljs.registerLanguage('bash', bash)
hljs.registerLanguage('shell', bash)
hljs.registerLanguage('sh', bash)
hljs.registerLanguage('powershell', bash)
hljs.registerLanguage('json', json)
hljs.registerLanguage('css', css)
hljs.registerLanguage('html', xml)
hljs.registerLanguage('xml', xml)
hljs.registerLanguage('rust', rust)
hljs.registerLanguage('go', go)
hljs.registerLanguage('java', java)
hljs.registerLanguage('csharp', csharp)
hljs.registerLanguage('cs', csharp)
hljs.registerLanguage('cpp', cpp)
hljs.registerLanguage('c', cpp)
hljs.registerLanguage('sql', sql)
hljs.registerLanguage('yaml', yaml)
hljs.registerLanguage('yml', yaml)
hljs.registerLanguage('markdown', markdown)
hljs.registerLanguage('md', markdown)
hljs.registerLanguage('diff', diff)

function CodeBlock({ code, language }: { code: string; language: string }) {
  const [copied, setCopied] = useState(false)
  const highlighted = useMemo(() => {
    try {
      if (language && hljs.getLanguage(language)) {
        return hljs.highlight(code, { language, ignoreIllegals: true }).value
      }
      return hljs.highlightAuto(code).value
    } catch {
      return null
    }
  }, [code, language])
  const copy = async () => {
    try {
      await bridge.system.copy(code)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1500)
    } catch {
    }
  }
  return (
    <div className="code-block">
      <div className="code-block__bar">
        <span className="code-block__lang mono">{language || 'text'}</span>
        <button type="button" className="code-block__copy" onClick={copy} aria-label={copied ? t('Copied') : t('Copy code')}>
          {copied ? <Check size={13} /> : <Copy size={13} />}
          <span>{copied ? t('Copied') : t('Copy')}</span>
        </button>
      </div>
      <pre className="code-block__pre"><code>{highlighted
        ? <span dangerouslySetInnerHTML={{ __html: highlighted }} />
        : code}</code></pre>
    </div>
  )
}

type CitationHandler = (page: number, words: string[]) => void

function ExternalLink({ href, children, onCitation }: { href?: string; children: ReactNode; onCitation?: CitationHandler }) {
  const citation = parseCitationHref(href)
  if (citation && onCitation) {
    return (
      <button
        type="button"
        className="citation-link"
        title={t('From your book')}
        onClick={(event) => { event.preventDefault(); onCitation(citation.page, citation.words) }}
      >{children}</button>
    )
  }
  return (
    <a
      href={href}
      onClick={(event) => {
        event.preventDefault()
        if (href && /^https?:\/\//i.test(href)) {
          bridge.system.openExternal(href).catch(() => {})
        }
      }}
    >
      {children}
    </a>
  )
}

function childrenToText(node: ReactNode): string {
  if (node == null || typeof node === 'boolean') return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map((child) => childrenToText(child)).join('')
  if (typeof node === 'object' && 'props' in node) {
    const element = node as { type?: unknown; props?: { children?: ReactNode } }
    const inner = childrenToText(element.props?.children)
    return element.type === 'p' || element.type === 'br' ? `\n${inner}\n` : inner
  }
  return ''
}

const splitPipeCells = (line: string): string[] => {
  let s = line.trim()
  if (s.startsWith('|')) s = s.slice(1)
  if (s.endsWith('|')) s = s.slice(0, -1)
  return s.split('|').map((cell) => cell.trim())
}

const isSeparatorCells = (cells: string[]) =>
  cells.length > 0 && cells.every((cell) => /^:?-{1,}:?$/.test(cell))

function fixTables(source: string): string {
  if (!source.includes('|')) return source
  const lines = source.split('\n')
  const out: string[] = []
  let inFence = false
  const sepRun = /\|\s*:?-{1,}:?\s*(?:\|\s*:?-{1,}:?\s*)+\|?/
  for (let i = 0; i < lines.length; i += 1) {
    let line = lines[i]
    if (/^\s*```/.test(line)) { inFence = !inFence; out.push(line); continue }
    if (inFence) { out.push(line); continue }
    line = line.replace(/([.:?])\s*>\s+/g, '$1 ')
    const match = line.match(sepRun)
    if (match && match.index !== undefined) {
      const headPart = line.slice(0, match.index)
      const tailPart = line.slice(match.index + match[0].length)
      const headCells = splitPipeCells(headPart)
      const sepCells = splitPipeCells(match[0])
      const tailCells = tailPart.trim() ? splitPipeCells(tailPart) : []
      const onlySeparator = !tailCells.length && isSeparatorCells(splitPipeCells(line))
      if (!onlySeparator && headCells.length > 0 && tailCells.length > 0) {
        const firstPipe = headPart.indexOf('|')
        const prefix = firstPipe > 0 ? headPart.slice(0, firstPipe).trim() : ''
        if (prefix) out.push(prefix)
        if (out.length && out[out.length - 1].trim()) out.push('')
        out.push(`| ${headCells.join(' | ')} |`)
        const seps = Array.from({ length: headCells.length }, (_, k) =>
          (sepCells[k] && /^:?-{1,}:?$/.test(sepCells[k]) ? sepCells[k] : '---'))
        out.push(`| ${seps.join(' | ')} |`)
        for (let c = 0; c < tailCells.length; c += headCells.length) {
          out.push(`| ${tailCells.slice(c, c + headCells.length).join(' | ')} |`)
        }
        continue
      }
      if (!onlySeparator && headCells.length > 0 && tailCells.length === 0 && headPart.includes('|')) {
        const firstPipe = headPart.indexOf('|')
        const prefix = firstPipe > 0 ? headPart.slice(0, firstPipe).trim() : ''
        if (prefix) out.push(prefix)
        if (out.length && out[out.length - 1].trim()) out.push('')
        out.push(`| ${headCells.join(' | ')} |`)
        const seps = Array.from({ length: headCells.length }, (_, k) =>
          (sepCells[k] && /^:?-{1,}:?$/.test(sepCells[k]) ? sepCells[k] : '---'))
        out.push(`| ${seps.join(' | ')} |`)
        continue
      }
      if (onlySeparator) {
        const header = [...out].reverse().find((l) => l.includes('|') && l.trim())
        if (header) {
          const n = splitPipeCells(header).length
          const cells = splitPipeCells(line)
          if (cells.length !== n) {
            const fixed = Array.from({ length: n }, (_, k) =>
              (cells[k] && /^:?-{1,}:?$/.test(cells[k]) ? cells[k] : '---'))
            out.push(`| ${fixed.join(' | ')} |`)
            continue
          }
        }
      }
    }
    out.push(line)
  }
  return out.join('\n')
}

function MarkdownBody({ content, onCitation }: { content: string; onCitation?: CitationHandler }) {
  return (
    <ReactMarkdown
      remarkPlugins={[remarkGfm]}
      components={{
        a: ({ href, children }) => <ExternalLink href={href} onCitation={onCitation}>{children}</ExternalLink>,
        code: ({ className: codeClass, children }) => {
          const language = /language-([\w-]+)/.exec(codeClass || '')?.[1] || ''
          const text = String(children ?? '').replace(/\n$/, '')
          if (language || text.includes('\n')) return <CodeBlock code={text} language={language} />
          return <code className="md-inline">{children}</code>
        },
        pre: ({ children }) => <>{children}</>,
        img: ({ alt }) => <span className="md-image">[{t('Image')}: {alt || t('attached')}]</span>,
        table: ({ children }) => <div className="md-table-wrap"><table>{children}</table></div>,
        blockquote: ({ children }) => {
          const parsed = parseBlockquote(childrenToText(children))
          if (parsed?.kind === 'flashcard') {
            return (
              <div className="flashcard">
                <div className="flashcard__q">{parsed.q}</div>
                <div className="flashcard__a">{parsed.a}</div>
              </div>
            )
          }
          if (parsed?.kind === 'table') {
            return (
              <div className="callout">
                <div className="callout__label">{parsed.label}</div>
                {parsed.caption && <div className="callout__text"><strong>{parsed.caption}</strong></div>}
                <div className="md-table-wrap">
                  <table>
                    <thead><tr>{parsed.head.map((cell, i) => <th key={i}>{cell}</th>)}</tr></thead>
                    <tbody>{parsed.rows.map((row, ri) => <tr key={ri}>{row.map((cell, ci) => <td key={ci}>{cell}</td>)}</tr>)}</tbody>
                  </table>
                </div>
              </div>
            )
          }
          if (parsed?.kind === 'callout') {
            return (
              <div className="callout">
                <div className="callout__label">{parsed.label}</div>
                <div className="callout__text">{parsed.text}</div>
              </div>
            )
          }
          return <blockquote>{children}</blockquote>
        },
      }}
    >
      {fixTables(content)}
    </ReactMarkdown>
  )
}

export const Markdown = memo(function Markdown({ content, className, onCitation }: { content: string; className?: string; onCitation?: CitationHandler }) {
  const raw = useMemo(() => plainMath(content), [content])
  const text = useMemo(() => (onCitation ? linkCitations(raw) : raw), [raw, onCitation])
  const quiz = useMemo(() => parseQuiz(raw), [raw])
  const linked = (value: string) => (onCitation ? linkCitations(value) : value)

  return (
    <div className={className ? `markdown ${className}` : 'markdown'}>
      {quiz ? (
        <>
          {quiz.intro ? <MarkdownBody content={linked(quiz.intro)} onCitation={onCitation} /> : null}
          <QuizView
            questions={quiz.questions}
            renderPrompt={(prompt) => <MarkdownBody content={linked(prompt)} onCitation={onCitation} />}
          />
          {quiz.outro ? <MarkdownBody content={linked(quiz.outro)} onCitation={onCitation} /> : null}
        </>
      ) : (
        <MarkdownBody content={text} onCitation={onCitation} />
      )}
    </div>
  )
})

