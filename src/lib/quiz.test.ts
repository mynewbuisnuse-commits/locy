// LOCY — this app was made by Abalayla (Ammar)
import { describe, expect, it } from 'vitest'
import { cleanQuizText, parseQuiz } from './quiz'

const screenshotQuiz = `1. What does Artificial Intelligence mean according to the text?

- A) The ability of a computer or machine to think, learn, and make decisions like a human.
- B) The ability of a computer or machine to process information.
- C) The ability of a computer or machine to generate new content.
- D) The ability of a computer or machine to create videos or pictures.

2. What is the definition of Deepfake as described in the text?

- A) A tool that creates fake images, videos, or voices that look real.
- B) A video showing a famous person saying things they didn't actually say.
- C) A technology that creates fake data to make it look real.
- D) The use of computers to detect fake content.

Answer Key:
1. A
2. A`

describe('parseQuiz', () => {
  it('parses the quiz format the writer produced, without leaking the key', () => {
    const quiz = parseQuiz(screenshotQuiz)
    expect(quiz).not.toBeNull()
    expect(quiz!.questions).toHaveLength(2)
    expect(quiz!.questions[0].number).toBe(1)
    expect(quiz!.questions[0].prompt).toContain('Artificial Intelligence')
    expect(quiz!.questions[0].options.map((option) => option.label)).toEqual(['A', 'B', 'C', 'D'])
    expect(quiz!.questions[0].options[0].text).toContain('think, learn')
    expect(quiz!.questions[0].answerLabel).toBe('A')
    expect(quiz!.questions[1].answerLabel).toBe('A')
    expect(JSON.stringify(quiz!.questions)).not.toContain('Answer Key')
  })

  it('accepts bold numbers/options and page receipts in the key', () => {
    const markdown = `**1.** What is the unit of force?

- **A.** Joule
- **B.** Newton
- **C.** Watt

**2.** Which one is a scalar?

- **A)** Velocity
- **B)** Speed
- **C)** Acceleration

**Answers:**
1. **B** (p. 12)
2. B (p. 13)`
    const quiz = parseQuiz(markdown)
    expect(quiz).not.toBeNull()
    expect(quiz!.questions[0].answerLabel).toBe('B')
    expect(quiz!.questions[1].answerLabel).toBe('B')
    expect(quiz!.questions[0].options[1].text).toBe('Newton')
  })

  it('makes true/false clickable and keeps only genuine short answers for reveal', () => {
    const markdown = `1. True or false: Computers can learn from data.

2. What does GAN stand for?

- A) General Adversarial Network
- B) Generative Adversarial Network
- C) Global Artificial Network

3. Define deepfake in one line.

Answer Key:
1. True
2. B
3. Synthetic media that imitates a real person.`
    const quiz = parseQuiz(markdown)
    expect(quiz).not.toBeNull()
    expect(quiz!.questions[0].options.map((option) => option.text)).toEqual(['True', 'False'])
    expect(quiz!.questions[0].answerLabel).toBe('A')
    expect(quiz!.questions[1].answerLabel).toBe('B')
    expect(quiz!.questions[2].answerText).toContain('Synthetic media')
  })

  it('returns null when there is no quiz key', () => {
    expect(parseQuiz('1. First point\n2. Second point\nA) not an answer key')).toBeNull()
  })

  it('returns null when an MCQ has no answer, instead of a dead click', () => {
    const markdown = `1. Question one?

- A) One
- B) Two

2. Question two?

- A) One
- B) Two

3. Question three?

- A) One
- B) Two

Answer Key:
1. A
2. B`
    expect(parseQuiz(markdown)).toBeNull()
  })

  it('strips markdown and citation links from option text', () => {
    expect(cleanQuizText('**A** [p. 12](locy://cite?page=12)')).toBe('A p. 12')
  })

  it('turns a true/false question without options into two clickable choices', () => {
    const markdown = `1. True or false: Computers can learn from data.

2. What does GAN stand for?

- A) General Adversarial Network
- B) Generative Adversarial Network

Answer Key:
1. True (p. 4)
2. B (p. 9)`
    const quiz = parseQuiz(markdown)
    expect(quiz).not.toBeNull()
    expect(quiz!.questions[0].options.map((option) => option.text)).toEqual(['True', 'False'])
    expect(quiz!.questions[0].answerLabel).toBe('A')
    expect(quiz!.questions[0].answerText).toBeUndefined()
  })

  it('does not mistake a decimal number for a question number', () => {
    const markdown = `1.5 + 2.5 = ?

- A) 4
- B) 5

Answer Key:
1. A`
    expect(parseQuiz(markdown)).toBeNull()
  })

  it('supports Arabic true/false answers with Arabic buttons', () => {
    const markdown = `1. صح أم خطأ: الذكاء الاصطناعي يتعلم من البيانات.

2. ما وحدة قياس القوة؟

- أ) جول
- ب) نيوتن

الإجابات:
1. صح (ص. 4)
2. ب (ص. 9)`
    const quiz = parseQuiz(markdown)
    expect(quiz).not.toBeNull()
    expect(quiz!.questions[0].options.map((option) => option.text)).toEqual(['صح', 'خطأ'])
    expect(quiz!.questions[0].answerLabel).toBe('A')
  })
})
