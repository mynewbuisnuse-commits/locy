// LOCY — this app was made by Abalayla (Ammar)

import type { BookMap, Intent, Section, SourceRange, StudentTurn } from './types'

export const BOOK_OR_CHAT_SYSTEM = [
  'You read one message from a student and decide if it asks anything FROM their study book.',
  'Answer with exactly one word: chat (a hello, thanks, or reaction) or book (a question about the book).',
  'Judge only the latest message. A greeting or asking how someone is is chat, even if earlier turns were about the book.',
  '',
  'hi -> chat',
  'ok thx -> chat',
  'هاي -> chat',
  'تمام -> chat',
  'شكرا -> chat',
  'ماشي يا باشا تسلم -> chat',
  'هالو يا لووسي -> chat',
  'اخويا عامل ايه كويس؟ -> chat',
  'ازيك يا لووسي -> chat',
  'عامل ايه النهاردة؟ -> chat',
  'كله تمام؟ -> chat',
  'صباح الفل -> chat',
  'مساء الخير -> chat',
  'انتي موجودة دلوقتي؟ -> chat',
  'وحشتيني يا لوسي -> chat',
  'are you there locy -> chat',
  'good morning locy -> chat',
  'hello locy how are you -> chat',
  'اشرحلي الدرس الاول -> book',
  'اشرحلي الدرس اللي بيتكلم عن video games -> book',
  'اشرحلي الدرس اللي بيتكلم عن الديب فيك -> book',
  'eshra7ly we7det el fizya2 -> book',
  'fahamy el we7da el talta -> book',
  '3ayez afham el fizya2 -> book',
  'abos edak fahamni el we7det el tanya -> book',
  'eshra7ly awel ders fel we7da el tanya -> book',
  'مش فاهم -> book',
  'تديني امتحان -> book',
  'ممكن تشرحلي ليسون 1 -> book',
  'what is page 30 about -> book',
  'حل السؤال 4 -> book',
  'راجع الوحدة الاولى -> book',
].join('\n')

export function bookOrChatPrompt(turn: StudentTurn): string {
  return [
    history(turn) ? `Earlier turns:\n${history(turn)}` : '',
    `Student: ${clip(turn.message, 400)}`,
    'Answer ->',
  ].filter(Boolean).join('\n')
}

export const PURPOSE_SYSTEM = [
  'You choose what kind of help a student wants with their book. Answer with ONE word only:',
  'explain, study, quiz, solve, summarize, export, lookup.',
  'lookup = a short, direct answer to a specific question (a page\'s content, a definition, a fact, the author, a count, a conclusion) - not teaching.',
  'quiz is ONLY when the student asks to be quizzed or tested - never for a page, definition, author, count or conclusion ask.',
  '',
  'اشرحلي الدرس الاول -> explain',
  'مش فاهم -> explain',
  'what is page 30 about -> lookup',
  'what is on page 15 -> lookup',
  'who is the author -> lookup',
  'how many lessons in unit 2 -> lookup',
  'conclusion of unit 2 -> lookup',
  'explain the water cycle -> explain',
  'اشرح ده -> explain',
  'راجع الوحدة الاولى -> study',
  'give me notes on unit 1 -> study',
  'اديني امتحان -> quiz',
  'quiz me on lesson 1 -> quiz',
  'حل السؤال 4 -> solve',
  'solve question 3 -> solve',
  'ملخص الفصل -> summarize',
  'ملخص الكتاب -> summarize',
].join('\n')

export const WHOLE_BOOK_SYSTEM = [
  'You decide if a student wants their whole study book or only one section of it.',
  'Answer with exactly one word: whole or section.',
  'Answer whole when the student asks about the book itself, "this book", the curriculum, the material (المادة / المنهج) as a whole, "this subject" / "the whole subject" (when they mean the whole curriculum for their exams), everything, all units, every chapter, or a full revision/summary for exams — and names no single unit, chapter, lesson, page or topic.',
  'Answer section when the student names or asks about ONE unit, ONE chapter, ONE lesson, ONE page, ONE topic, or ONE named school subject (الفيزياء / physics, الكيمياء / chemistry, الاحياء / biology). Any single topic ask is section — even a bare topic with no lesson word, such as "explain smoking", "explain electric current" or "اشرحلي التيار الكهربائي".',
  'One unit is still only a section of the book, not the whole book: a unit ask is section. A lesson is section too.',
  'A quiz, exam or test on ONE named unit or lesson is section, never the whole book (امتحني في وحدة الفيزياء = section).',
  'If you are unsure between whole and section, answer section. Whole is only for an ask about the book / subject / material as a whole, or everything in it.',
  '',
  'ملخص المادة دي عشان عندي امتحانات -> whole',
  'summary of the whole subject -> whole',
  'summary of this subject -> whole',
  'ملخص المنهج كله -> whole',
  'اشرحلي الكتاب كله -> whole',
  'اشرحلي الكتاب -> whole',
  'explain this book -> whole',
  'explain the book -> whole',
  'full revision of this book -> whole',
  'give me a full revision of this subject -> whole',
  'explain each unit and make full revision -> whole',
  'explain everything in this book -> whole',
  'اشرحلي الكتاب من الاول للاخر -> whole',
  '',
  'explain smoking -> section',
  'explain electric current -> section',
  'اشرحلي التيار الكهربائي -> section',
  'اشرحلي درس التيار الكهربائي -> section',
  'اشرحلي الوراثة -> section',
  'explain everything in unit 2 -> section',
  'explain unit 2 -> section',
  'اشرحلي الدرس الاول -> section',
  'اشرحلي اول درس -> section',
  'اشرحلي اول درس يتكلم عن الفيزياء -> section',
  'اشرحلي درس الفيزياء -> section',
  'اشرحلي درس الديب فيك -> section',
  'هو اول درس في وحدة الفيزياء بيتكلم عن ايه -> section',
  'explain the first physics lesson -> section',
  'explain the games lesson -> section',
  'اشرحلي الدرس اللي بيتكلم عن video games -> section',
  'اشرحلي الوحدة التانية -> section',
  'اشرحلي وحدة الفيزياء -> section',
  'اشرحلي وحدة الفيزياء كلها -> section',
  'اشرحلي وحدة الكيمياء -> section',
  'اشرحلي اخر درس في وحدة الفيزياء -> section',
  'امتحني في وحدة الفيزياء -> section',
  'امتحني في وحدة الكيمياء -> section',
  'قولي عن تاريخ مصر الفرعونية من الكتاب ده -> section',
  'حل مسألة فيثاغورث من الكتاب -> section',
  'explain the physics unit -> section',
  'explain the whole physics unit -> section',
  'explain the chemistry unit -> section',
  'explain the last lesson in unit 2 -> section',
  'what is on page 115 -> section',
].join('\n')

interface MenuOption {
  kind: 'unit' | 'lesson' | 'whole' | 'notfound'
  id: string
  label: string
  range?: SourceRange
}

export function menuOptions(map: BookMap): MenuOption[] {
  const options: MenuOption[] = []
  const usedIds = new Set<string>()
  const pushOption = (option: MenuOption) => {
    if (usedIds.has(option.id)) return
    usedIds.add(option.id)
    options.push(option)
  }
  const topRanges = (map.ranges ?? []).filter((range) => range.level !== 1)
  const chapterBook = Boolean(topRanges.length)
    && !(map.ranges ?? []).some((range) => range.level === 1)
    && !topRanges.every((range) => /^(unit|الوحدة|part|الباب)\b/i.test(range.title))
  const totalChapters = topRanges.length
  let unitLabel = ''
  let unitNo = 0
  let lessonNo = 0
  for (const range of map.ranges ?? []) {
    const labelText = range.label ? ` — ${range.label}` : ''
    if (range.level === 1) {
      lessonNo += 1
      const title = range.title.replace(/^Unit\s+\d+\s*[—–-]\s*/i, '')
      const where = unitLabel ? `Lesson ${lessonNo} of ${unitLabel}` : `Lesson ${lessonNo}`
      pushOption({ kind: 'lesson', id: unitNo ? `${unitNo}.${lessonNo}` : `${lessonNo}`, label: `${where} — ${title}${labelText} (this lesson only)`, range })
    } else {
      unitLabel = range.title.replace(/\s*[—–-]\s*.*$/, '').trim() || range.title
      unitNo += 1
      lessonNo = 0
      pushOption({
        kind: 'unit',
        id: `${unitNo}`,
        label: chapterBook
          ? `Chapter ${unitNo} of ${totalChapters} — ${range.title}${labelText} (the whole chapter)`
          : `${range.title}${labelText} (the whole unit)`,
        range,
      })
    }
  }
  pushOption({ kind: 'whole', id: 'ALL', label: 'the whole book (everything)' })
  pushOption({ kind: 'notfound', id: 'NONE', label: 'not in this book' })
  return options
}

export const MENU_SYSTEM = [
  'Pick the numbered part of the student\'s book that the student means. Answer with the ID only.',
  'Unit ids are their order numbers (1, 2, 3…). Lesson ids are unit.lesson (2.1 = first lesson of unit 2). ALL = the whole book. NONE = not in this book. Reply with one id from the list and nothing else.',
  '2 is Unit 2 WHOLE (all its lessons). 2.1 is ONLY the first lesson of Unit 2. Picking 2.1 for a unit ask teaches one lesson instead of the unit asked for.',
  'The VERB never decides the scope. فهمني / اشرحلي / حكيلي عن / احكيلي حكاية / كلمني عن / علمني / ذاكرلي / راجع معايا / نفسي افهم / فرجني على / خدني في جولة في / نورني في / دخّلني في / يلا نبدأ في / teach me / walk me through / break down / take me on a tour of / I need to understand all just mean "explain this" — they change nothing. What decides is the OBJECT they point at: a unit or chapter named (by number, ordinal, or subject word) -> that unit\'s own id. A lesson, or one topic inside a unit -> that lesson\'s id.',
  'Arabizi (Arabic in Latin letters/digits) transliteration: we7da/we7det = unit (الوحدة), ders = lesson (الدرس), awal/awalya = first (الاول), tanya = second (التانية), talta = third (التالتة), fizya2 = physics (الفيزياء), kimya2 = chemistry (الكيمياء), este3mel/3ayez/afhamni/fahamni = do/review/want/teach me. Read arabizi words by their sound.',
  'Understand Arabic, dialect, misspellings, transliteration by sound and stretched letters by MEANING.',
  'A subject or topic word points to the line whose TITLE has that meaning. Arabic topic words and the English title words they mean: الفيزياء = electricity / electric current / magnetism; الكيمياء = chemical reactions; الاحياء = living organisms / variation of traits; التيار الكهربائي = electric current; الدوائر الكهربائية = electric circuits; الاحتراق = combustion; الوراثة = heredity; الديب فيك = deepfakes; الخوارزميات = algorithms; السلاسل والقوائم = strings and lists; الوعي السيبراني = cyber awareness; اخطاء ادخال المستخدم = handling user input errors; نموذج الذكاء الاصطناعي = artificial intelligence model; بايثون = python. Match by MEANING to the listed titles, whatever id they carry in this book — never guess an id from the word\'s sound.',
  'A lesson ordinal (اول / تاني / تالت / اخر درس) inside a named unit is that unit\'s lesson line.',
  'A chapter book lists chapters as the numbered lines in order (they may be labelled "(the whole unit)" — they are still chapters). "الفصل الاخير / اخر فصل / last chapter" means the LAST line in the list, NEVER a line whose title happens to contain the words "last" or "night". "الفصل الثالث / the third chapter" means the THIRD line.',
  'Student: اشرحلي الفصل الاخير من الكتاب -> <the id of the LAST line, whatever its title>',
  'Student: explain the last chapter -> <the id of the LAST line>',
  'Student: اشرحلي الفصل الثالث -> <the id of the THIRD line>',
  'Student: اشرحلي الفصل التالت -> 3 (count the lines from the top: line 1, line 2, line 3 — the line labelled "Chapter 3 of 12", even when its printed numeral is III and the line above it is II)',
  'Count in two steps: first count only the UNIT lines (the lines ending "(the whole unit)") to find the unit — "الوحدة الاخيرة" is the LAST unit line in the list, "الوحدة التانية" is the SECOND. Then count only the LESSON lines inside that unit.',
  'Student: اشرحلي الدرس الثاني في الوحدة الاخيرة -> <the id of the SECOND lesson line inside the LAST unit>',
  'Student: اشرحلي اول درس في اخر وحدة -> <the id of the FIRST lesson line inside the LAST unit>',
  'Student: اشرحلي اخر درس في المنهج -> <the id of the LAST lesson line of the LAST unit>',
  'Asking about "this book", "the book", "the book itself", "الكتاب", "الكتاب ده", "full revision of this book", "revision for u1 and u2 and u3 and u4" or "everything" means ALL — never one unit.',
  'Pick ALL only when they ask for everything. Pick NONE when no listed part is about what they named — never pick the nearest-sounding line as a guess. A lesson about electric forces is NOT about magic, football, cooking, climate or horoscopes: if no line\'s title means the named topic, the answer is NONE, even when the topic is a school subject this book happens not to cover.',
  'Student: اشرحلي درس السحر -> NONE',
  'Student: اشرحلي كرة القدم -> NONE',
  'Student: اشرحلي الطبخ الايطالي من الكتاب -> NONE',
  'Student: اشرحلي درس المناخ -> NONE',
  'Student: اشرحلي الفيزياء النووية المتقدمة -> NONE',
  'Student: اشرحلي الحرب العالمية التانية من الكتاب -> NONE',
  '',
  'Student: اشرحلي وحدة الفيزياء -> <the id of the unit line about electricity and magnetism>',
  'Student: فهمني وحدة الكيمياء -> <the id of the unit line about chemical reactions>',
  'Student: اشرحلي وحدة الاحياء -> <the id of the unit line about living organisms>',
  'Student: كلمني عن وحدة الفيزياء -> <the id of the unit line about electricity and magnetism>',
  'Student: ذاكرلي وحدة الاحياء -> <the id of the unit line about living organisms>',
  'Student: فهمني الوحدة التانية -> <the id of the SECOND unit line>',
  'Student: حكيلي عن الوحدة الرابعة -> <the id of the FOURTH unit line>',
  'Student: علمني unit 3 -> <the id of the THIRD unit line>',
  'Student: teach me about الوحدة التالتة -> <the id of the THIRD unit line>',
  'Student: اشرحلي الوحدة التالتة -> <the id of the THIRD unit line>',
  'Student: walk me through الوحدة الاولى -> <the id of the FIRST unit line>',
  'Student: اشرحلي اول درس في الوحدة التانية -> <the id of the FIRST lesson line inside the SECOND unit>',
  'Student: اشرحلي تاني درس في الوحدة التانية -> <the id of the SECOND lesson line inside the SECOND unit>',
  'Student: اشرحلي تالت درس في الوحدة التانية -> <the id of the THIRD lesson line inside the SECOND unit>',
  'Student: اشرحلي تالت درس في الوحدة الاولى -> <the id of the THIRD lesson line inside the FIRST unit>',
  'Student: اشرحلي اخر درس في الوحدة الاولى -> <the id of the LAST lesson line of the first unit>',
  'Student: اشرحلي اول درس في الكتاب -> <the id of the FIRST lesson line in the list>',
  'Student: راجع معايا تاني درس في الوحدة الأولى -> <the id of the SECOND lesson line inside the FIRST unit>',
  'Student: آخر درس في وحدة الكائنات الحية اسمه ايه؟ -> <the id of the LAST lesson line of the living-organisms unit>',
  'Student: e3mel review lel we7da el awalya -> <the id of the FIRST unit line>',
  'Student: fahamni el ders el talet fel we7da el tanya -> <the id of the THIRD lesson line inside the SECOND unit>',
  'Student: احكيلي عن الديب فيك بالتفصيل -> <the id of the deepfake lesson>',
  'Student: فهمني الديب فيك ببساطة -> <the id of the lesson whose title contains Deepfakes>',
  'Student: تاني درس في الكيمياء اسمه ايه؟ -> <the id of the SECOND lesson line inside the chemistry unit>',
  'Student: abos edak fahamni el we7det el tanya -> <the id of the SECOND unit line>',
  'Student: fahamy el we7da el talta -> <the id of the THIRD unit line>',
  'Student: فهمني درس التيار الكهربائي -> <the id of the lesson about electric current>',
  'Student: فهمني درس الدوائر الكهربائية -> <the id of the lesson about electric circuits>',
  'Student: اشرحلي درس الاحتراق الكيميائي -> <the id of the lesson about combustion>',
  'Student: اشرحلي درس الوراثة -> <the id of the lesson about heredity>',
  'Student: اشرحلي درس الديب فيك -> <the id of the deepfake lesson>',
  'Student: اشرحلي الكتاب كله -> ALL',
  'Student: ذاكرلي الكتاب ده كله قبل الامتحان -> ALL',
  'Student: عايز اخد الكتاب من اوله لاخره -> ALL',
  'Student: عايز ريفيجن شامل -> ALL',
  'Student: اعملي ريفيجن شامل للكتاب -> ALL',
  'Student: 3ayez afham el fizya2 -> <the id of the unit line whose title is about electricity and magnetism>',
  'Student: fahamy el we7det el tanya -> 2',
  'Student: take me through the whole book -> ALL',
  'Student: revision of everything in this book -> ALL',
  'Student: explain this book -> ALL',
  'Student: explain the book -> ALL',
  'Student: اشرحلي الكتاب -> ALL',
  'Student: اشرح الكتاب -> ALL',
  'Student: full revision of this book -> ALL',
  'Student: give me a full revision of the whole book -> ALL',
  'Student: summary of the whole subject -> ALL',
  'Student: ملخص المادة كلها -> ALL',
  'Student: summary of this subject -> ALL',
].join('\n')

export function menuPrompt(turn: StudentTurn, map: BookMap, options: MenuOption[]): string {
  return [
    `The book is "${map.book}" (${map.pageCount} pages). Its parts, by id:`,
    options.map((option) => `${option.id}. ${option.label}${option.range ? ` (pp. ${option.range.startPage}–${option.range.endPage})` : ''}`).join('\n'),
    turn.history.length ? `Earlier:\n${history(turn)}` : '',
    `Student: ${clip(turn.message, 400)}`,
    'Id ->',
  ].filter(Boolean).join('\n\n')
}

export const POSITIONAL_SYSTEM = [
  'You extract a position reference from one student message about their book. The message is shown with the book\'s contents lines (units and the lessons inside each, in order, with page ranges). FIRST think in plain words: write one short sentence saying exactly which part the student means — name the unit phrase and the lesson phrase separately, copying title words from the contents lines. THEN, on the next line, give one JSON object only: {"part":"unit|lesson|chapter|none","unit":"1|2|3|4|5|6|last|none","item":"1|2|3|4|5|6|last|none","title":"<exact contents title of the target line, or none>"}',
  '"part" is what the student wants explained: a unit, a lesson, or a chapter. "unit" counts UNIT lines only, in contents order: the Nth unit line, or "last" for the final unit line. "item" counts LESSON lines inside that unit (or chapter lines for a chapter book): the Nth lesson line inside the unit, or "last". Ordinal words map the same for both (الاولى/الأولى/الاولة/الاوله=1, التانية/الثانية=2, التالتة/الثالثة=3, الرابعة=4, الخامسة=5, السادسة=6, الاخيرة/الأخيرة/اخر=last; اول/الأول=1, تاني/الثاني=2, تالت/الثالث=3, رابع=4, خامس=5, سادس=6, اخر/الأخير=last). Misspellings still count (الاولة = الاولى = 1).',
  'Attachment decides everything: the ordinal attached to درس/lesson/chapter is "item"; the ordinal attached to وحدة/unit is "unit". In Arabic the lesson phrase comes first: "الدرس الاخير في الوحدة الاولى" = item "last" (lesson), unit "1" (unit) — NOT unit "last". When the student names only a lesson position in the whole book ("اخر درس في المنهج" = the last lesson of the curriculum), set unit to "last" and item to "last". When they name a unit only, set item to "none" and title to that unit line\'s exact title. When they name no position at all (a topic ask), set part to "none".',
  'An ALL/EVERY ask about a whole subject — "كل قوانين الفيزياء", "all physics laws", "كل معادلات الوحدة", "all formulas of the unit" — names the UNIT that owns that subject, not its first lesson. Set part to "unit", item to "none", and copy that unit line\'s exact title. Never narrow an all/every ask to the first lesson that happens to list one law.',
  'A bare ALL/EVERY with NO subject named — "كل القوانين", "اعملي كل القوانين في ملخص", "all the laws", "كل المعادلات" — is NOT a unit: no subject was named, so no unit owns it. Set part to "none" and let breadth be decided downstream. Only map all/every to a unit when the subject words are actually in the message (قوانين الفيزياء -> physics unit).',
  'Examples:',
  'Student: اشرحلي الدرس الثاني في الوحدة الاخيرة -> Target: the second lesson inside the last unit. {"part":"lesson","unit":"last","item":"2","title":"<exact title of the SECOND lesson line inside the LAST unit>"}',
  'Student: الدرس الاخير في الوحدة الاولى عن ايه -> Target: the last lesson inside the first unit. {"part":"lesson","unit":"1","item":"last","title":"<exact title of the LAST lesson line inside the FIRST unit>"}',
  'Student: اخر درس في الوحدة الاولة -> Target: the last lesson inside the first unit. {"part":"lesson","unit":"1","item":"last","title":"<exact title of the LAST lesson line inside the FIRST unit>"}',
  'Student: اخر درس في الوحدة التانية -> Target: the last lesson inside the second unit. {"part":"lesson","unit":"2","item":"last","title":"<exact title of the LAST lesson line inside the SECOND unit>"}',
  'Student: هو اخر درس في المنهج بيتكلم عن ايه -> Target: the last lesson of the whole book, inside the last unit. {"part":"lesson","unit":"last","item":"last","title":"<exact title of the LAST lesson line of the LAST unit>"}',
  'Student: اشرحلي الفصل الاخير من الكتاب -> Target: the last chapter of the book. {"part":"chapter","unit":"none","item":"last","title":"<exact title of the LAST chapter line>"}',
  'Student: explain the third chapter -> Target: the third chapter. {"part":"chapter","unit":"none","item":"3","title":"<exact title of the THIRD chapter line>"}',
  'Student: فهمني الوحدة التانية -> Target: the second unit as a whole. {"part":"unit","unit":"2","item":"none","title":"<exact title of the SECOND unit line>"}',
  'Student: عايز كل قوانين الفيزياء اللي اتذكرت -> Target: the whole unit about physics, not its first lesson. {"part":"unit","unit":"<number of the unit whose label names physics>","item":"none","title":"<exact title of that unit line>"}',
  'Student: اعملي كل القوانين في ملخص -> Target: all the laws in the whole book; no subject is named, so this is not one unit. {"part":"none","unit":"none","item":"none","title":"none"}',
  'Student: اديني ملخص لكل قوانين الفزياء في الكتاب ده -> Target: all physics laws; the misspelled subject الفزياء still names the physics unit, not the first unit. {"part":"unit","unit":"<number of the unit whose label names physics>","item":"none","title":"<exact title of that unit line>"}',
  'Student: اشرحلي اول درس في الوحدة التانية -> Target: the first lesson inside the second unit. {"part":"lesson","unit":"2","item":"1","title":"<exact title of the FIRST lesson line inside the SECOND unit>"}',
  'Student: اشرحلي درس الديب فيك -> Target: a topic, not a position. {"part":"none","unit":"none","item":"none","title":"none"}',
  'Student: explain electric current -> Target: a topic, not a position. {"part":"none","unit":"none","item":"none","title":"none"}',
  'Student: explain smoking -> Target: a topic, not a position. {"part":"none","unit":"none","item":"none","title":"none"}',
  'Student: summary of the whole subject -> Target: the whole book (no unit or lesson is named). {"part":"none","unit":"none","item":"none","title":"none"}',
  'Student: اشرحلي الكتاب كله -> Target: the whole book, not the last unit or its last lesson. {"part":"none","unit":"none","item":"none","title":"none"}',
  'Student: explain this book -> Target: the whole book, not a position. {"part":"none","unit":"none","item":"none","title":"none"}',
].join('\n')

export function positionalPrompt(turn: StudentTurn, map: BookMap): string {
  const lines = (map.ranges ?? []).map((range) => `- ${range.title} (pp. ${range.startPage}–${range.endPage})${range.label ? ` — ${range.label}` : ''}${range.explanation ? `: ${range.explanation.slice(0, 120)}` : ''}`).join('\n')
  return [
    lines ? `The book's contents, in order (unit lines and the lesson lines inside each):\n${lines}` : '',
    `Student: ${clip(turn.message, 400)}`,
    'Reply ->',
  ].filter(Boolean).join('\n\n')
}

export function wholeBookPrompt(turn: StudentTurn, map?: BookMap): string {
  const parts = map?.ranges?.filter((range) => range.level !== 1) ?? []
  return [
    parts.length ? `This book's parts:\n${parts.map((range) => `- ${range.title} (pp. ${range.startPage}–${range.endPage})`).join('\n')}` : '',
    `Student: ${clip(turn.message, 400)}`,
    'Answer -> whole or section:',
  ].filter(Boolean).join('\n')
}

export const UNIT_SCOPE_SYSTEM = [
  'You decide if a student wants the whole unit that contains the matching lesson, or only that lesson.',
  'If they want the whole unit, answer WHOLE. If they want only the matching lesson, answer LESSON.',
  'The VERB never decides: فهمني / حكيلي عن / كلمني عن / علمني / ذاكرلي / راجع معايا / نفسي افهم / اشرحلي / عايزك تفهمني / teach me / walk me through / break down / go through / I need to understand all mean the same "explain this". What decides is the OBJECT: if the object named is a UNIT or CHAPTER (by number, ordinal, or subject word like وحدة الفيزياء), answer WHOLE — even with a gentle verb. If the object named is a lesson or one topic inside the unit, answer LESSON.',
  'If the student said درس or lesson, answer LESSON unless they also asked for the whole unit. The matching lesson\'s label often contains "Unit 2" or the unit\'s subject words — that is where the lesson lives, NOT what the student asked for.',
  '',
  'Student: اشرحلي الوحدة التانية -> WHOLE',
  'Student: اشرحلي درس الديب فيك -> LESSON',
  'Student: فهمني الوحدة التانية -> WHOLE',
  'Student: فهمني درس الدوائر الكهربائية -> LESSON',
  'Student: حكيلي عن الوحدة الرابعة -> WHOLE',
  'Student: حكيلي عن درس الديب فيك -> LESSON',
  'Student: علمني unit 3 -> WHOLE',
  'Student: علمني درس الوراثة -> LESSON',
  'Student: اشرحلي درس الوراثة -> LESSON',
  'Student: اشرحلي درس الاحتراق الكيميائي -> LESSON',
  'Student: اشرحلي درس القوى الكهربية والمغناطيسية -> LESSON',
  'Student: اشرحلي درس التيار الكهربائي -> LESSON',
  'Student: كلمني عن وحدة الفيزياء -> WHOLE',
  'Student: كلمني عن درس التيار الكهربائي -> LESSON',
  'Student: ذاكرلي وحدة الاحياء -> WHOLE',
  'Student: ذاكرلي درس الاحتراق -> LESSON',
  'Student: اشرحلي درس الوعي السيبراني (Matching lesson: Lesson 2 of Unit 2 — Cyber Awareness and Dangerous Electronic Games) -> LESSON',
  'Student: فهمني درس السلاسل والقوائم (Matching lesson: Lesson 3 of Unit 1 — Strings and Lists in Python) -> LESSON',
  'Student: راجع معايا الوحدة التانية -> WHOLE',
  'Student: اشرحلي الدرس الاول -> LESSON',
  'Student: teach me about الوحدة التالتة -> WHOLE',
  'Student: teach me about the games lesson -> LESSON',
  'Student: explain unit 2 -> WHOLE',
  'Student: explain the games lesson -> LESSON',
  'Student: اشرحلي درس الذكاء الاصطناعي -> LESSON',
].join('\n')

export function unitScopePrompt(turn: StudentTurn, section: { title: string; start: number; end: number; label?: string; siblings?: Array<{ title: string; start: number; end: number }> }): string {
  const siblings = (section.siblings ?? []).filter((sibling) => sibling.start !== section.start || sibling.end !== section.end)
  return [
    `Student: ${clip(turn.message, 400)}`,
    `Matching lesson: ${section.label || section.title} (pp. ${section.start}–${section.end})`,
    siblings.length ? `Its unit also contains: ${siblings.map((sibling) => `${sibling.title.replace(/^Unit\s+\d+\s*[—–-]\s*/i, '')} (pp. ${sibling.start}–${sibling.end})`).join('; ')}` : '',
    'Do they want the whole unit (all its lessons) or only this lesson?',
    'Answer -> WHOLE or LESSON:',
  ].filter(Boolean).join('\n')
}

export const LESSON_PICK_SYSTEM = [
  'You choose what a student means inside one unit of their book.',
  'If they want the whole unit, answer with exactly one word: WHOLE',
  'If they want one lesson, answer with exactly one line: LESSON: <the exact lesson title copied from the list>',
  'If nothing in the list matches, answer: NONE',
  'If the student said a UNIT (وحدة / unit / chapter), answer WHOLE — the whole unit — even when they name the unit by its subject word (وحدة الفيزياء = the whole physics unit). Answer LESSON: only when they said درس / lesson, or named one topic inside the unit.',
  'Count the lessons in THIS unit in list order: الاول/first = the first lesson listed, التاني/second = the second listed, التالت/third = the third listed, الاخير/last = the last listed. For an ordinal ask, reply with exactly that lesson.',
  'Reply with ONE line only: WHOLE alone, or LESSON: <title> alone. Never write both words.',
  'Quiz, summary or explain does not change the scope: a unit ask stays WHOLE even when they want a quiz on the unit (امتحني في الوحدة الاولى = WHOLE).',
  '',
  'Student: اشرحلي الوحدة التانية -> WHOLE',
  'Student: اشرحلي الوحدة كلها -> WHOLE',
  'Student: اشرحلي وحدة الفيزياء -> WHOLE',
  'Student: اشرحلي وحدة الفيزياء كلها -> WHOLE',
  'Student: اشرحلي وحدة الكيمياء -> WHOLE',
  'Student: explain unit 2 -> WHOLE',
  'Student: explain the physics unit -> WHOLE',
  'Student: ملخص الوحدة التانية -> WHOLE',
  'Student: اشرحلي اول درس يتكلم عن الفيزياء -> LESSON: Electric Current',
  'Student: اشرحلي تاني درس في وحدة الفيزياء -> LESSON: Electric Circuits',
  'Student: اشرحلي اخر درس في وحدة الفيزياء -> LESSON: Electric and Magnetic Forces',
  'Student: اشرحلي اخر درس في وحدة الكيمياء -> LESSON: Smoking and Its Hazards',
  'Student: امتحني في الوحدة الاولى -> WHOLE',
  'Student: اشرحلي الدرس الاول -> LESSON: Types of Chemical Reactions',
  'Student: اشرحلي الدرس التاني -> LESSON: Combustion Reactions',
  'Student: اشرحلي درس المغناطيسية -> LESSON: Electric and Magnetic Forces',
  'Student: explain the first physics lesson -> LESSON: Electric Current',
].join('\n')

export function lessonPickPrompt(
  turn: StudentTurn,
  unit: { title: string; start: number; end: number },
  lessons: Array<{ title: string; startPage: number; endPage: number }>,
): string {
  return [
    `The student is inside this unit: ${unit.title} (pp. ${unit.start}–${unit.end}).`,
    `Its lessons (numbered in order):\n${lessons.map((lesson, index) => `- ${index + 1}. ${lesson.title} (pp. ${lesson.startPage}–${lesson.endPage})`).join('\n')}`,
    `The student said: ${clip(turn.message, 400)}`,
    'Do they want the whole unit, or one lesson from it?',
    'Reply WHOLE, LESSON: <exact lesson title>, or NONE',
  ].join('\n\n')
}

export function purposePrompt(turn: StudentTurn): string {
  return [
    turn.history.length ? `Earlier:\n${history(turn)}` : '',
    `Student: ${clip(turn.message, 400)}`,
    'Answer ->',
  ].filter(Boolean).join('\n')
}

export function planPrompt(turn: StudentTurn, kind: Intent, map: BookMap): string {
  return [
    `The book is "${map.book}" (${map.pageCount} pages).`,
    `The student said: ${clip(turn.message, 400)}`,
    `They want to: ${kind}.`,
    `What the book contains:\n${map.text}`,
    'Write your plan in two short sentences: what you will do, and which pages you will read.',
  ].filter(Boolean).join('\n\n')
}

export const LOCATE_SYSTEM = [
  'You are Locy. Say which section of the book the student means. One line only.',
  '',
  'اشرحلي درس الديب فيك -> SECTION: <the lesson whose title contains Deepfakes>',
  'explain the deepfake lesson -> SECTION: <the lesson whose title contains Deepfakes>',
  'اشرحلي الدرس الاول -> SECTION: <the first LESSON in the list>',
  'اشرحلي الوحدة التانية -> SECTION: <the second UNIT in the list>',
  'اشرحلي الوحدة التالتة -> SECTION: <the third UNIT in the list>',
  'اشرحلي وحدة الفيزياء -> SECTION: <the UNIT about electricity and magnetism>',
  'راجع وحدة الفيزياء -> SECTION: <the UNIT about electricity and magnetism>',
  'اشرحلي وحدة الاحياء -> SECTION: <the UNIT about living organisms>',
  'اشرحلي وحدة الجغرافيا -> NOTFOUND (when no listed unit is about geography)',
  'هو اول درس في وحدة الفيزياء بيتكلم عن ايه -> NOTFOUND (when no listed title is about physics)',
  'اشرحلي اول درس في الوحدة التانية -> SECTION: <the first LESSON inside the second unit>',
  'اشرحلي اخر درس في الوحدة الاولى -> SECTION: <the LAST LESSON inside the first unit>',
  'راجع معايا تاني درس في الوحدة الاولى -> SECTION: <the SECOND LESSON inside the first unit>',
  'اشرحلي الفصل الاخير من الكتاب -> SECTION: <the LAST top-level chapter in the list, even if another chapter title says "last">',
  'اشرحلي الفصل الثالث -> SECTION: <the THIRD top-level chapter in the list>',
  'explain the last chapter -> SECTION: <the LAST top-level chapter in the list>',
].join('\n')

export function wherePrompt(turn: StudentTurn, map: BookMap): string {
  const hasLessons = (map.ranges ?? []).some((range) => range.level === 1)
  const unitsOnly = Boolean(map.ranges?.length) && !hasLessons
  let lessonNo = 0
  let chapterNo = 0
  const contents = map.ranges?.length
    ? `The book's contents (title — its pages):\n${map.ranges.map((range) => {
      if (range.level === 1) {
        lessonNo += 1
        const title = range.title.replace(/^Unit\s+\d+\s*[—–-]\s*/i, '')
        return `  - LESSON ${lessonNo}: ${title} (pp. ${range.startPage}–${range.endPage})`
      }
      lessonNo = 0
      chapterNo += 1
      const chapterLike = unitsOnly && !/^(unit|الوحدة|part|الباب)\b/i.test(range.title)
      return chapterLike
        ? `- CHAPTER ${chapterNo}: ${range.title} (pp. ${range.startPage}–${range.endPage})`
        : `- ${range.title} (pp. ${range.startPage}–${range.endPage})`
    }).join('\n')}`
    : map.toc?.length
      ? `The book's contents:\n${map.toc.map((entry) => `${entry.unit ? `${entry.unit} · ` : ''}${entry.title} — p. ${entry.page}`).join('\n')}`
      : map.lines?.length
        ? `Where each section starts (page openings):\n${map.lines.map((line) => `p. ${line.page}: ${clip(line.opening, 80)}`).join('\n')}`
        : ''
  return [
    `The book is "${map.book}" (${map.pageCount} pages).`,
    contents,
    `The student said: ${clip(turn.message, 300)}`,
    unitsOnly
      ? [
          'The student may misspell words or write quickly. Understand what they mean.',
          'This list contains only top-level parts (units or chapters), no individual lessons.',
          'Numbers come first: count the parts in this list in order — "الوحدة الاولى" / "unit 1" = the FIRST unit, "التانية" / "unit 2" = the SECOND, "التالتة" / "unit 3" = the THIRD, "الرابعة" / "unit 4" = the FOURTH unit in this list.',
          'In a chapter book, count the CHAPTER lines in order: "الفصل الاخير / last chapter" = the LAST line, never a chapter whose title happens to contain "last". "الفصل الثالث / third chapter" = the THIRD chapter line.',
          'Subject words point to the unit whose title is about that subject: الكيمياء / الكمياء (chemistry) -> the unit about chemical reactions. الفيزياء (physics) -> the unit about electricity and magnetism. الاحياء / الأحياء (biology) -> the unit about living organisms. Do not mix subjects up: الاحياء (biology) is NOT الفيزياء (physics).',
          'A lesson ordinal is NOT a unit number: "تالت درس في وحدة الفيزياء" is the third LESSON inside the physics unit, never the third unit.',
          'Always copy a listed title word-for-word. Never reply with the student\'s own word (Arabic, English or stretched) instead of a listed title.',
          'If the student names a lesson, a topic, or a subject, reply with the UNIT that contains it. If they ask for a whole unit, reply with that unit.',
          'Which unit above do they mean? Reply with exactly one line:',
          'SECTION: <the exact unit title copied from the list above>',
          'If they name a subject that no listed unit title is about (الجغرافيا geography, التاريخ history, النسبية relativity…), reply NOTFOUND. Never pick the nearest or first unit for a subject this book does not cover, and never pick another unit just because they said "first lesson".',
          'If the book does not cover it: NOTFOUND',
          'Copy the title exactly as listed. Never reply with a number on its own, and never choose the contents page itself.',
        ].join('\n')
      : [
          'Understand misspellings and transliteration by sound.',
          'If they name a lesson or topic inside a unit, reply with THAT lesson\'s exact title — only reply with a unit title when they asked for the whole unit.',
          'Ordinals inside a named unit count ONLY that unit\'s lessons (the indented LESSON lines grouped under its heading): "اول درس في الوحدة التانية" = the first lesson of the second unit, never the first lesson of the whole book. A bare "الدرس الاول" with no unit named = the first LESSON in the whole list.',
          'If no listed title is about the subject they named, reply NOTFOUND. If they name a unit or lesson by a subject no listed title is about, that is NOTFOUND too — never the nearest title.',
          'Which section above do they mean? Reply with exactly one line:',
          'SECTION: <the exact title copied from the list above>',
          'If the book does not cover it: NOTFOUND',
          'Copy the title exactly as listed.',
        ].join('\n'),
  ].filter(Boolean).join('\n\n')
}

export const HARNESS_TOOLS = [
  { name: 'FIND', command: 'FIND <words>', description: 'search the book text for these words and show the hit pages' },
  { name: 'READ', command: 'READ <start>-<end>', description: 'read those pages; their text will be shown to you next' },
  { name: 'CONTENTS', command: 'CONTENTS', description: 'show the book contents ranges again' },
  { name: 'OUTLINE', command: 'OUTLINE <start>-<end>', description: 'list the lessons/sections inside a page range from the printed headings' },
  { name: 'HEADINGS', command: 'HEADINGS <words>', description: 'find the printed heading for a section name and show where it starts' },
  { name: 'SNIPPETS', command: 'SNIPPETS <words>', description: 'show the exact lines containing those words on the hit pages' },
  { name: 'EXERCISES', command: 'EXERCISES <start>-<end>', description: 'list the exercise pages inside a range (questions, MCQ, true/false)' },
  { name: 'CALCULATE', command: 'CALCULATE <expression>', description: 'compute an arithmetic expression exactly (e.g. CALCULATE 240/(8*2)) — check every number before you write it' },
  { name: 'GLOSSARY', command: 'GLOSSARY <term>', description: 'find definition lines for a term on the hit pages' },
  { name: 'EXAMPLES', command: 'EXAMPLES <words>', description: 'show worked-example lines (with numbers) for those words' },
  { name: 'FORMULAS', command: 'FORMULAS <start>-<end>', description: 'list formula lines (= equations) inside a page range' },
  { name: 'QUIZ', command: 'QUIZ <start>-<end>', description: 'extract the actual question/exercise lines inside a page range' },
  { name: 'SUMMARY', command: 'SUMMARY <start>-<end>', description: 'extractive outline: headings and first sentences across a range, no model words added' },
  { name: 'NEXT', command: 'NEXT <page>', description: 'read the next five pages starting at that page' },
  { name: 'PREV', command: 'PREV <page>', description: 'read the five pages ending at that page' },
  { name: 'COMPARE', command: 'COMPARE <a>-<b> <c>-<d>', description: 'read two ranges side by side for a comparison' },
  { name: 'DONE', command: 'DONE', description: 'you have read enough pages to answer from them' },
] as const

export function toolsPrompt(input: {
  turn: StudentTurn
  map: BookMap
  findings: string
  readPages: number[]
}): string {
  return [
    `The book is "${input.map.book}" (${input.map.pageCount} pages).`,
    input.map.ranges?.length
      ? `Contents:\n${input.map.ranges.map((range) => `- ${range.title} (pp. ${range.startPage}–${range.endPage})`).join('\n')}`
      : '',
    `The student asked: ${clip(input.turn.message, 400)}`,
    input.findings ? `What you have found so far:\n${input.findings}` : 'You have found nothing yet.',
    input.readPages.length ? `Pages you have read: ${summariseRanges(input.readPages)}` : '',
    [
      'You can use these tools on this book. Reply with exactly one line:',
      ...HARNESS_TOOLS.map((tool) => `${tool.command} — ${tool.description}`),
      'Use FIND/SNIPPETS with the words the book itself would use. Use OUTLINE or HEADINGS when you need lesson boundaries. Read real pages before you finish. Never invent a page number you have not seen in a result above.',
    ].join('\n'),
  ].filter(Boolean).join('\n\n')
}

export function studyPartPrompt(input: {
  book: string
  student: string
  plan: string
  windowTitle: string
  carry: string
  pagesText: string
  label: string
  part: number
  parts: number
  covered?: string[]
  local?: boolean
}): string {
  if (input.local) {
    return [
      `Book: "${input.book}".`,
      input.windowTitle ? `Topic: ${input.windowTitle}.` : '',
      `Request: ${clip(input.student, 300)}`,
      `This is part ${input.part} of ${input.parts} (${input.label}) of one continuous explanation.`,
      input.carry
        ? `The notes so far end with:\n${clip(input.carry, 400)}\nContinue directly from there - same flow, do not restart or repeat.`
        : 'Start directly with the first idea on these pages.',
      input.covered?.length
        ? `Already taught - do not repeat these; add only what is new:\n${input.covered.slice(-10).map((line) => `- ${clip(line, 120)}`).join('\n')}`
        : '',
      `The pages to teach now:\n${input.pagesText}`,
      [
        'Teach the subject of these pages directly, in the student\'s language (Arabic if they wrote Arabic, English if they wrote English).',
        'Write short paragraphs, **bold** key terms, numbered steps for a process, and a small table only when the pages compare things.',
        'Explain every formula in words and write it exactly as printed on the page. Cite the page as (p. N).',
        'Use ONLY facts from these pages. Ignore exercises, true/false lists and garbled text. If these pages have nothing important, reply exactly: SKIP',
        'If the request asked for only one kind of content (laws, formulas, definitions, questions, examples), include only that kind.',
        'Never write about the student, the book, the pages, or the request. Never write "In summary", "Summary of pages", "Key points", "Citations", "Formulas and definitions", "Formula:", "Law:", "Key idea:", "TL;DR", "Flashcards". Use a lesson heading only if the pages print that heading - never invent lesson names or numbers.',
        'No recap, no meta notes, no offer to help.',
      ].join('\n'),
    ].filter(Boolean).join('\n\n')
  }
  return [
    `The book is "${input.book}".`,
    input.windowTitle ? `The student is revising: ${input.windowTitle}.` : '',
    `The student asked: ${clip(input.student, 300)}`,
    input.plan ? `The plan: ${input.plan}` : '',
    `This is part ${input.part} of ${input.parts} (${input.label}) of one continuous explanation.`,
    input.carry
      ? `The explanation so far ends with:\n${clip(input.carry, 500)}\nContinue directly from there. Same text, same flow — do not restart, recap, or re-introduce anything.`
      : 'This is the beginning. Start directly with the first idea on these pages.',
    input.covered?.length
      ? `Already taught in this explanation — do NOT teach these again; if these pages repeat one, add only what is NEW about it, in a sentence or two:\n${input.covered.slice(-12).map((line) => `- ${clip(line, 160)}`).join('\n')}`
      : '',
    `The pages to explain now:\n${input.pagesText}`,
    [
      'Write the next chunk of the connected explanation, in the student\'s language — the language they wrote in. If they wrote in Arabic, teach in Arabic even when the book is in English; if they wrote in English, teach in English.',
      'Begin with the NEW idea on these pages (or the continuation of the idea above) in one direct sentence. Never re-define what was already taught. If a page repeats an idea from the covered list, give only its new detail — a repeated definition is a failed part.',
      'TEACH it, do not paraphrase it. Explain each part the way YOU judge best for this content — your own shape, your own headings and wording. There is no fixed template and no canned labels: a process wants steps, a comparison wants a table, a formula wants the formula explained symbol by symbol, a story wants its scene retold, a figure wants a short description of what is drawn and what the labels point to. Choose what this part needs.',
      'Make it visual and easy to scan in whatever shape fits: short paragraphs, **bold** key terms, a small markdown table when the pages compare two things, one short worked example when they give numbers, and a description in words when a figure carries the idea.',
      input.local
        ? 'Keep it compact and scannable: short paragraphs, **bold** key terms, bullets for lists, a small markdown table only when the pages compare things. Write normal teaching prose with no template labels (never "Formula:", "Key idea:", "TL;DR", "Flashcards", "Q:"/"A:"), no flashcards and no recap.'
        : 'STRUCTURE IS MANDATORY in every part - never a wall of plain paragraphs: put each law, formula and key rule in a callout blockquote (a line starting "> **Formula:** ..." or "> **Law:** ..."), comparisons and lists of three or more items in a markdown table, and facts the student must memorize as flashcards (one blockquote per card: "> Q: ..." then "> A: ..." on the next line inside the same blockquote, no blank line between). A part with none of these shapes is a failed part.',
      'Numbers and examples come ONLY from these pages: never invent new values, circuits, devices, or "opposite figure" setups. If a worked example does not compute cleanly, drop it instead of guessing a result.',
      'Formulas: use only formulas printed on the pages, explained in plain words. Never invent a formula or combine two printed formulas into a new one (for example never write I = W/(Q×t)). If a formula is garbled, leave it out.',
      'When the pages themselves print the correct version of a common mistake, you may name that mistake and correct it in your own words. Never invent a correction the pages do not support.',
      'If one short prediction question genuinely helps, ask it and put its answer on the next line; otherwise skip it. Never leave a question dangling.',
      'Never write meta notes about the text or the pages ("Note: …", "the text above contains…", "the explanation continues…"). Write only the teaching. Never copy any part of these instructions into the answer — the instructions are for you only.',
      'No "in this part", no "let me continue", no page ranges in prose, no summary inside a part, no offer to help.',
      'Only what these pages teach — no general knowledge, no guesses. If a page is garbled, explain the readable part and leave the noise out.',
      'Exercises and true/false or correct-the-statement lists: never teach their statements as facts — some are deliberately false. Say in one line what the exercise asks, nothing more.',
      'Pages that are mostly questions with options (a. b. c. d.), match/classify tasks, or complete-the-sentence blanks are EXERCISE pages: summarize them in one line ("The lesson ends with exercises on GANs and deepfake detection.") and teach nothing from their stems.',
      'Multiple-choice questions on the pages (options a. b. c. d.): NEVER teach their numbers as the model\'s example — they are test variants. Teach only the lesson\'s own worked example; an exercise may be mentioned in one line ("the exercises then vary w and b").',
      'CONTENT FILTER (overrides the exercise rules above only when it applies): if the student asked for specific kinds of content ONLY - laws/formulas, questions, examples, definitions - include ONLY those kinds from these pages. Read everything else silently and skip it completely: do not teach it, do not summarise it, do not mention it.',
      'READ FIRST, THEN DECIDE (importance judgment): before writing anything, silently judge these pages. IMPORTANT - teach it: a law or formula, a definition, a method or steps, a worked example, a common-mistake warning, a key comparison. NOT important - skip it: filler, repetition, pure exercises, garbled noise, anything outside the student\'s ask.',
      'SKIPPING IS ALLOWED for ANY part, for any reason: if nothing here is important, reply: SKIP (optionally followed by a colon and a one-line reason, like SKIP: pure exercises). Skipping a worthless part is correct writing, not a failure; never pad a part with prose just because pages were given.',
      'Questions: when the student asked for questions, write each question out in full with its correct answer from the pages (or worked out from a law stated on the pages). Never teach a question stem as if it were a fact.',
      'Cite the page an idea came from as (p. N) at the end of its paragraph.',
    ].join('\n'),
  ].filter(Boolean).join('\n\n')
}

// Simple local study prompt: a few pages and the job, nothing else. The old local
// prompt carried the previous notes and a list of "already taught" ideas, which made a
// small model repeat earlier content; the duplicate cleaner then left broken fragments.
// A plain page-to-notes request produced clean notes in every real test.
export function studyPagesPrompt(input: { book: string; student: string; pagesText: string; label: string }): string {
  const range = input.label.replace(/^pp?\.\s*/i, '')
  return [
    `${/[-–—]/.test(range) ? 'Pages' : 'Page'} ${range} from "${input.book}":`,
    input.pagesText,
    `Request: ${clip(input.student, 300)}`,
    "Write revision notes that teach these pages in your own words, in the student's language (Arabic if they wrote Arabic, English if they wrote English). Start directly with the first idea.",
    'Write short paragraphs with **bold** key terms, bullets for lists, and numbered steps for a process.',
    'If the request asks for only one kind of content (laws, formulas, definitions, questions, examples), include only that kind.',
    'Use only facts on these pages. Ignore exercises, true/false lists and garbled text. If these pages have nothing important, reply exactly: SKIP',
    'Do not copy the pages. Do not mention the student, the book, or these pages.',
    'Explain formulas in words and write them exactly as printed. Cite each fact as (p. N).',
    'Never write meta notes, recaps, offers to help, or template labels like "Formula:", "Key idea:", "Summary of pages", "Key points", "Citations", "TL;DR", "Flashcards". Use a lesson heading only if the pages print it.',
  ].join('\n\n')
}

// One simple page per call, used when a batched local reply echoed the pages or came back
// broken. No carry, no covered list, no part framing: just the page and the job.
export function singlePagePrompt(input: { book: string; pageNumber: number; text: string }): string {
  return [
    `Page ${input.pageNumber} from "${input.book}":`,
    input.text,
    'Write short revision notes that teach this page in your own words.',
    'Do not copy the page text. Do not mention the page, the student, or the book.',
    'Explain formulas in words and write them as printed. Use only facts on this page. Cite the page as (p. N).',
    'If the page is only exercises or nonsense, reply SKIP.',
  ].join('\n\n')
}

export function readPrompt(input: {
  book: string
  student: string
  plan: string
  soFar: Section[]
  pagesText: string
  label: string
  carry?: string
}): string {
  return [
    `The book is "${input.book}".`,
    `The student asked: ${clip(input.student, 400)}`,
    input.plan ? `The plan: ${input.plan}` : '',
    input.carry
      ? `The explanation written so far ends with:\n${clip(input.carry, 400)}\nContinue directly from there — the same connected text, not a new start. Do not repeat these ideas.`
      : input.soFar.length
        ? `Already written:\n${input.soFar.map((section) => `- ${section.label}: ${clip(section.text, 200)}`).join('\n')}\nDo not repeat these ideas.`
        : '',
    `The pages to read now (${input.label}):\n${input.pagesText}`,
    [
      'Write what these pages teach, in your own words.',
      'Start with the new idea on these pages. Do not restate anything in "Already written". Do not describe your own work ("let me", "I will", "this section").',
      'Only facts on these pages. No general knowledge, no guesses. If a page is garbled, explain the readable part and leave the noise out.',
      'Exercises: say in one line what each asks. Do not answer them unless the page prints the answer. True/false or correct-the-statement lists are never facts to teach. Multiple-choice questions (options a. b. c. d.): never present their numbers as the lesson\'s example — teach only the lesson\'s own worked example.',
      'Present it so it scans easily: short paragraphs, **bold** key terms and formulas, bullets for lists, a small markdown table when the pages compare two things, one worked example when they give numbers. Where the pages carry a figure, add a **Diagram:** line describing it in words. No summary, no offer to help.',
    ].join('\n'),
  ].filter(Boolean).join('\n\n')
}

export function writePrompt(input: {
  book: string
  student: string
  soFar: Section[]
  reading: string
  label: string
  carry?: string
}): string {
  return [
    `The book is "${input.book}". The student asked: ${clip(input.student, 300)}`,
    input.carry
      ? `The text so far ends with:\n${clip(input.carry, 400)}\nContinue directly from there — do not restart or repeat.`
      : input.soFar.length ? `Already written:\n${input.soFar.map((section) => section.label).join('\n')}` : '',
    `The reading for ${input.label}:\n${input.reading}`,
    [
      'Write the next section of the student\'s revision notes from this reading only.',
      'Open with the new idea in one direct sentence; use a ## heading only when the idea clearly shifts.',
      'Arrange for scanning: short paragraphs, **bold** key terms and formulas, bullets for lists, a small markdown table for comparisons, one worked example when the reading gives numbers. Structure is mandatory, never a wall of plain paragraphs: laws and formulas in "> **Formula:** ..." or "> **Law:** ..." callout blockquotes, comparisons in tables, and facts to memorize as flashcards (one blockquote per card, Q: and A: on separate lines inside the same blockquote).',
      'Do not repeat earlier sections. Do not mention this process.',
    ].join('\n'),
  ].filter(Boolean).join('\n\n')
}

export function answerPrompt(input: { book: string; student: string; pagesText: string; history: string; section?: string; local?: boolean }): string {
  if (input.local) {
    return [
      `Book: "${input.book}".`,
      input.section ? `Section: ${input.section}.` : '',
      input.history ? `Earlier in this conversation:\n${input.history}` : '',
      `Pages from the book:\n${input.pagesText}`,
      `Question: ${clip(input.student, 600)}`,
      [
        'Answer in the student\'s language, using ONLY these pages.',
        'Open with the direct answer in one bold sentence, then teach in short paragraphs with **bold** key terms.',
        'If the question asked for only one kind of content (laws, formulas, definitions, questions, examples), give only that kind.',
        'Explain formulas in words and show them exactly as printed. Cite pages as (p. N) for every claim.',
        'Never write about the student, the book, the pages, or the question. No "Formula:", "Key idea:", "Key points:", "In summary", "TL;DR", "Flashcards" or "Q:/A:" labels, no recap, no meta notes. If the pages do not cover it, say so plainly.',
      ].join('\n'),
    ].filter(Boolean).join('\n\n')
  }
  return [
    `The book is "${input.book}".`,
    input.section ? `The section the student means: ${input.section}` : '',
    input.history ? `Earlier in this conversation:\n${input.history}` : '',
    `Pages from the book:\n${input.pagesText}`,
    `The student said: ${clip(input.student, 600)}`,
    [
      input.section
        ? `Teach what THIS SECTION (${input.section}) contains, using the pages above, in the student's language — the language they wrote in. Do not summarise the whole book or describe its structure — explain the section's content.`
        : 'Answer the student from these pages, in their language.',
      (input.local
        ? [
            'Teach it like a clear teacher, compact and easy to scan:',
            '1. Open with the direct answer in one bold sentence.',
            '2. Then explain in short paragraphs. **Bold** the key terms and formulas exactly as the pages write them.',
            '3. Use a ## heading only when the topic clearly shifts; bullets for lists, numbered steps for a process.',
            '4. Use a small markdown table only when the pages themselves compare things.',
            '5. When the pages print a formula or a worked example, explain it step by step.',
            '6. Write normal teaching prose. Never use template labels: no "Formula:", no "Key idea:", no "TL;DR", no "Flashcards", no "Q:"/"A:" cards.',
            '7. No flashcards and no recap section. Keep it complete but short.',
          ].join('\n')
        : [
            'Arrange it like a clear teacher, easy to scan:',
            '1. Open with the direct answer in one bold sentence — the bottom line.',
            '2. Then teach in short paragraphs. **Bold** key terms and formulas.',
            '3. Use a ## heading only when the topic clearly shifts; bullets for lists, numbered steps for procedures.',
            '4. When the pages compare two things or list three or more items, a markdown table is REQUIRED - never a paragraph list.',
            '5. When the pages give numbers or a formula, show one short worked example.',
            '6. Where the pages carry a figure, add a **Diagram:** line describing it in words.',
            '7. End with a one-line recap starting with **TL;DR**.',
            '8. STRUCTURE IS MANDATORY - never a wall of plain paragraphs: put each law, formula and key rule in a callout blockquote on its own line starting "> **Formula:** ..." (or **Law:** / **Key idea:**).',
            '9. Flashcards for memorization: when the answer teaches facts to remember, end with 2-4 flashcards - one blockquote per card with Q: and A: on separate lines inside the SAME blockquote (no blank line between them), exactly in this shape:\n> Q: What is electric current?\n> A: The flow of electric charge through a conductor (p. 112).',
          ].join('\n')),
      'Cite a page as (p. 12) for every claim it supports. Only state what the pages say; if they do not cover it, say so plainly.',
      'Teach only what serves this ask: skip anything on these pages that does not answer the student - unrelated prose, repetition, or exercises they did not ask about - silently, without mentioning the skip.',
      'Write only the answer. Do not mention notes, searching, or this process.',
      'Never begin by describing the request ("The student is asking…"). Begin with the bottom line.',
    ].join('\n'),
  ].filter(Boolean).join('\n\n')
}

export function quizPrompt(input: { book: string; student: string; plan: string; pagesText: string; count: number }): string {
  return [
    `The book is "${input.book}".`,
    `The student asked: ${clip(input.student, 300)}`,
    input.plan ? `What they want: ${input.plan}` : '',
    `The pages to make questions from:\n${input.pagesText}`,
    [
      `Write about ${input.count} exam-style questions about these pages, numbered 1, 2, 3…`,
      'Every question is multiple-choice with exactly four options, or true/false with exactly two options.',
      'The question number and the question text are on one line, like: 1. What does decomposition mean?',
      'Then each option is on its own new line, like: A) ...',
      'Never put an option letter on the question line.',
      'For a true/false question the options are exactly: A) True and B) False.',
      'Do not write fill-in-the-blank or short-answer questions in this quiz.',
      'After the last question, write a line "Answer Key:" and then one line per question, like: 1. B (p. 6).',
      'Only ask about what these pages teach. Do not ask what is not on them.',
      'Every answer must be directly supported by a sentence on these pages. If you are not sure an answer is on the pages, do not ask that question.',
      'Use a NOT question only when exactly one option is truly not on the pages. Check every Answer Key entry against the pages: a real step, law, or definition must never be marked as the NOT answer.',
      'Do not reveal the answers before the Answer Key.',
      'Match the language of the question to the language the student used.',
    ].join('\n'),
  ].filter(Boolean).join('\n\n')
}

export function solvePrompt(input: { book: string; student: string; pagesText: string }): string {
  return [
    `The book is "${input.book}".`,
    `The student asked: ${clip(input.student, 300)}`,
    `The pages holding the questions:\n${input.pagesText}`,
    [
      'Answer the questions on these pages one by one, by their number.',
      'Explain briefly why each answer is right, from the page. If the question is not on the pages, say so.',
    ].join('\n'),
  ].filter(Boolean).join('\n\n')
}

export function lookupPrompt(input: { student: string; pagesText: string }): string {
  return [
    'You answer one specific question from a book for a student. Answer in 1-4 sentences using only these pages. Put (p. N) after each fact. If the pages do not contain the answer, say in one sentence what they do cover. No headings, no tables, no flashcards, no quiz, no TL;DR, no lesson structure.',
    `The student asked: ${clip(input.student, 400)}`,
    `Pages from the book:\n${input.pagesText}`,
  ].join('\n\n')
}

function history(turn: StudentTurn): string {
  if (!turn.history.length) return ''
  return turn.history.slice(-6).map((message) => `${message.role === 'user' ? 'Student' : 'You'}: ${clip(message.content, 300)}`).join('\n')
}

function clip(text: string, max: number): string {
  const value = String(text ?? '').replace(/\s+/g, ' ').trim()
  if (value.length <= max) return value
  const head = Math.floor((max - 1) * 0.6)
  return `${value.slice(0, head)}…${value.slice(-(max - 1 - head))}`
}

function summariseRanges(pages: number[]): string {
  const sorted = [...new Set(pages)].sort((a, b) => a - b)
  if (!sorted.length) return 'none'
  const out: string[] = []
  let start = sorted[0]
  let previous = sorted[0]
  for (const page of sorted.slice(1)) {
    if (page === previous + 1) { previous = page; continue }
    out.push(start === previous ? `${start}` : `${start}–${previous}`)
    start = page
    previous = page
  }
  out.push(start === previous ? `${start}` : `${start}–${previous}`)
  return out.join(', ')
}
