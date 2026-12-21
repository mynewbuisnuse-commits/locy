// LOCY - this app was made by Abalayla (Ammar)
import { describe, expect, it } from 'vitest'
import { looksUngrounded } from '../src/lib/answering'

const programmingEvidence = `Problem solving in computer science often begins with decomposition, which means breaking a complex problem into smaller, manageable subproblems. Each subproblem can then be solved independently, and the partial solutions are combined into a complete solution. Abstraction is closely related: it hides unnecessary implementation details and focuses on the essential properties of a problem. For example, a programmer might design a function that sorts a list without worrying about the internal sorting algorithm at the call site. Pattern recognition helps identify similarities between a new problem and problems already solved. Algorithm design then turns the abstract plan into precise steps that a computer can execute. Debugging and testing check whether the steps produce the expected output. These four pillars, decomposition, abstraction, pattern recognition, and algorithm design, are taught in every introductory programming course.`

const shannonEvidence = `Claude Shannon was an American mathematician and engineer who founded information theory. In his landmark 1948 paper he modelled communication as a source, a transmitter, a noisy channel, and a receiver. Messages are encoded into binary digits, or bits, so that redundant information can be removed before transmission and reconstructed afterward. Shannon showed that reliable communication is possible over noisy channels if the encoding rate stays below channel capacity, and he introduced the bit as the fundamental unit of information. His mathematical precision influenced modern computing, digital communication systems, error correcting codes, and data compression. Efficient algorithms for encoding, decoding, compressing, and transmitting data all trace their roots to Shannon's theoretical framework, which remains central to computer science and electrical engineering today.`

const arabicEvidence = `يبدأ حل المشكلات في علوم الحاسوب غالبا بتفكيك المشكلة الكبيرة إلى مشكلات أصغر يسهل حلها بشكل مستقل. ويقصد بالتفكيك تجزئة المسألة المعقدة إلى أجزاء صغيرة يمكن التعامل معها خطوة بخطوة ثم تجميع الحلول الجزئية في حل كامل. ويرتبط التجريد بهذا المفهوم ارتباطا وثيقا فهو يخفي تفاصيل التنفيذ غير الضرورية ويركز على الخصائص الأساسية للمشكلة. على سبيل المثال قد يصمم المبرمج دالة ترتب قائمة دون الاهتمام بخوارزمية الترتيب الداخلية. كما يساعد التعرف على الأنماط في اكتشاف أوجه التشابه بين المشكلة الجديدة والمشكلات التي سبق حلها. ثم يحول تصميم الخوارزمية الخطة المجردة إلى خطوات دقيقة يستطيع الحاسوب تنفيذها. وأخيرا يتحقق الاختبار وتصحيح الأخطاء من أن الخطوات تنتج الناتج المتوقع. وتدرس هذه الأركان الأربعة تفكيك المشكلات والتجريد والتعرف على الأنماط وتصميم الخوارزميات في كل دورة برمجة تمهيدية.`

describe('looksUngrounded', () => {
  it('accepts a realistic explanation with headings, list labels and numbers', () => {
    const answer = `# Problem Solving

**Decomposition** is the first pillar. It means breaking a large problem into smaller parts that are easier to solve.

- **First**, identify the subproblems.
- **Example**: sorting a list can be split into comparing items and swapping them.
- **Note**: each part should be tested separately.

Abstraction hides unnecessary details and keeps the important properties. Pattern recognition looks for similarities with problems you already solved. Finally, algorithm design turns the plan into precise steps. In step 2 you write the algorithm, and in step 3 you test it.`
    expect(looksUngrounded(answer, programmingEvidence)).toBe(false)
  })

  it('flags an unrelated hallucinated answer with numbers', () => {
    const answer = `Photosynthesis converts sunlight into chemical energy inside chloroplasts. Plants absorb carbon dioxide and water, producing glucose and oxygen. Chlorophyll pigments capture light energy in the thylakoid membranes. The Calvin cycle fixes carbon into sugars during 6 rounds of reactions. This process happens in 2 stages and releases oxygen gas.`
    expect(looksUngrounded(answer, programmingEvidence)).toBe(true)
  })

  it('returns false for short or empty evidence', () => {
    const answer = `Photosynthesis converts sunlight into chemical energy inside chloroplasts. Plants absorb carbon dioxide and water, producing glucose and oxygen.`
    expect(looksUngrounded(answer, 'Decomposition breaks problems into smaller parts.')).toBe(false)
    expect(looksUngrounded(answer, '')).toBe(false)
    expect(looksUngrounded(answer, '   \n\t  ')).toBe(false)
  })

  it('returns false for a short answer', () => {
    expect(looksUngrounded('Photosynthesis sunlight.', programmingEvidence)).toBe(false)
  })

  it('accepts a related Arabic answer', () => {
    const answer = `# حل المشكلات

**التفكيك** هو الخطوة الأولى، ويعني تقسيم المشكلة الكبيرة إلى مشكلات أصغر يسهل حلها.

- **أولا**، حدد المشكلات الفرعية.
- **مثال**: ترتيب قائمة يمكن تقسيمه إلى مقارنة العناصر وتبديلها.
- **ملاحظة**: يجب اختبار كل جزء بشكل منفصل.

التجريد يخفي التفاصيل غير الضرورية ويحتفظ بالخصائص المهمة. التعرف على الأنماط يبحث عن أوجه التشابه مع المشكلات التي سبق حلها. وأخيرا يحول تصميم الخوارزمية الخطة إلى خطوات دقيقة.`
    expect(looksUngrounded(answer, arabicEvidence)).toBe(false)
  })

  it('flags an unrelated Arabic answer', () => {
    const answer = `تقوم النباتات الخضراء بعملية البناء الضوئي لتحويل ضوء الشمس إلى طاقة كيميائية مخزنة في جزيئات الجلوكوز. تمتص أوراق النبات ثاني أكسيد الكربون والماء من البيئة المحيطة. تحتوي البلاستيدات الخضراء على صبغة الكلوروفيل التي تلتقط الطاقة الضوئية. تحدث التفاعلات الضوئية داخل الأغشية وتنتج الأكسجين والأدينوسين ثلاثي الفوسفات. ثم تثبت دورة كالفن الكربون وتحوله إلى سكريات خلال عدة خطوات.`
    expect(looksUngrounded(answer, arabicEvidence)).toBe(true)
  })

  it('accepts proper nouns and inflected words present in the evidence', () => {
    const answer = `# Shannon and Algorithms

Claude Shannon explained information theory with mathematical precision. His work influenced modern computing and digital communication systems.

- **First**, messages are encoded as bits.
- **Second**, noisy channels require error correction.
- **Finally**, efficient algorithms compress redundant data before transmission.`
    expect(looksUngrounded(answer, shannonEvidence)).toBe(false)
  })
})
