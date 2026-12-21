# Harness contract

The harness prepares what the model sees and carries out the model's plan. It does not decide what the student wants.

## The loop

| Step | What happens |
|---|---|
| 0. Settle | The model is asked one small question: chat or book? It answers with one word. If it answers chat, the student gets a short warm reply and the turn ends. |
| 1. Think | The model makes two small decisions: the purpose (explain, study, quiz, solve, summarize or export), then its plan once the purpose is known. |
| 2. Source | The harness attaches the source the conversation already has. It never substitutes a different source, and reads one book at a time. |
| 3. Compact | The harness packs the conversation and source to fit the context window. It keeps the request whole and drops old, unrelated chatter. |
| 4. Plan | The model writes its plan in its own words: the job (search, read, write or revise), where it will look (the book's own structure, not a regex), and what the finished `.md` must contain. |
| 5. Run | The model carries out its plan: search the source, summarize, append to the `.md`, and repeat until its plan says the file is complete. |
| 6. Show | The `.md` is given to the student as the model wrote it. |

## What the harness supplies

1. **The source.** The conversation's source(s), unchanged.
2. **The conversation.** Recent turns, compacted, request intact.
3. **The book map.** Page numbers and their first lines, plus any printed
   contents page. This lets the model see the book's structure; the harness
   does not decide "L1 = pp. 5–23".
4. **The window.** Room to think and write. If the request is bigger, the
   model decides to read in batches; the harness does not pre-split pages.
5. **The file.** An empty `.md` the model appends to, section by section.
6. **Progress.** Which part and page range is being read, so the student
   sees the work. Progress is reporting, not deciding.

## What the model decides

The harness must not make these decisions.

| Decision | What decided it before (removed) |
|---|---|
| What the student wants | keyword/dispatcher overrides |
| Which pages "L1" / "ليسون 1" means | `resolveScope` regex + scan |
| Which source to read | harness fallback to first source |
| Whether a question is answerable | search tool's "No matches" |
| How to split a large book | `makeParts` (fixed 6-page chunks) |
| What the .md contains, in what order | `partGist` / topic ledger |
| When the .md is complete | harness loop count |

## What happens on failure

- **Model unreachable** → an honest error, with no invented answer.
- **Model says "not in this book"** → shown as it is; never widened to the whole book.
- **Model's plan needs more reads** → it asks for the next batch itself.

## Small questions for a 2B model

A 2B model is reliable on a single-word choice with worked examples, and
unreliable on a free-form multi-line answer. Asked for "INTENT/WANTS/WHERE/PLAN"
in one go, it always answered `explain` and invented content ("Introduction to
Biology"). The harness therefore asks the model many small questions in
sequence (chat-or-book, then purpose, then pages, then next step), each with a
one-word or one-line answer. Every answer is still the model's decision; none
is a keyword list in the harness.

A single call is still not enough: one-word classifiers froze on the wrong
word for real questions ("what is a flowchart?" → chat). Each classifier is
therefore asked three times and the majority wins (a tie goes to reading the
book, which is the safe choice). The old dispatcher used the same majority for
the same measured reason.

## Two lessons with the same name

A book can have two "Lesson 1" (Unit 1 p. 5, Unit 2 p. 100). The printed
contents page is parsed into (title → page) entries (`toc.ts`), and when the
model's pick is ambiguous it is asked one choice question with numbered
options. It answers a single choice reliably; it cannot plan its way out of
the ambiguity.

## Prompt echoes

The harness strips lines that are its own text echoed back by the model
("The pages to explain now:", "part 3 of 10 in the running revision", scanner
header noise). This removes the harness's own instructions from the output;
anything the model wrote stays.

## Test checklist

These must all pass on the real model.

| # | Case | Expected |
|---|---|---|
| 1 | `hi` | greeting, no book read |
| 2 | `مش فاهم` after an answer | explains the last answer from the source, no re-scan of whole book |
| 3 | `L1` on PONY | model resolves to the lesson's real pages |
| 4 | `ليسون 1` on Prep3 | model resolves to Lesson 1: Types of Chemical Reactions |
| 5 | `revise unit 1` | .md filled in sections, each section NEW content |
| 6 | `explain page 30` | only p.30 content |
| 7 | `is unit 9 in this book?` | honest "no" |
| 8 | `ok thx` | short close, no book |
| 9 | an exercise page | no worked answers |
| 10 | garbled OCR page | noise left out, clear part explained |
