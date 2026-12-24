// The review page is where a verdict actually gets made, and none of it is
// reachable from run.mjs: the keyboard queue, the in-place repaint and the
// progress arithmetic all live in template.html. This builds a real portal off
// the same fixture and drives it. Needs puppeteer, a devDependency here.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { CLASSES } from '../lib/classify.mjs'
import { renderPage } from '../lib/page.mjs'

const HERE = import.meta.dirname

let puppeteer
try {
  puppeteer = (await import('puppeteer')).default
} catch {
  console.log(
    'skipped: puppeteer did not resolve, so template.html is unchecked.\n' +
      '         run `pnpm install` to cover the review page.',
  )
  process.exit(0)
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gene-review-browser-'))
const fixture = path.join(tmp, 'fixture')
const portal = path.join(tmp, 'portal')
execFileSync('node', [path.join(HERE, 'make-fixture.mjs'), fixture], {
  stdio: 'pipe',
})
execFileSync(
  'node',
  [
    path.join(HERE, '..', 'bin', 'make-portal.mjs'),
    '--prediction',
    path.join(fixture, 'prediction.gff3'),
    '--reference',
    path.join(fixture, 'reference.gff3'),
    '--fasta',
    path.join(fixture, 'genome.fa'),
    '--assembly',
    'test',
    '--no-capture',
    '--out',
    portal,
  ],
  { stdio: 'pipe' },
)

let failures = 0
// React commits a render after the event that caused it, and an effect can
// schedule a second pass, so reading the DOM straight after a keypress races
// it. Poll until the page settles on the answer; a wrong one still fails, one
// second later.
async function check(name, produce, expected) {
  const want = JSON.stringify(expected)
  const deadline = 1000
  let actual
  let thrown
  for (let waited = 0; ; waited += 25) {
    thrown = null
    try {
      actual = await produce()
      if (JSON.stringify(actual) === want) {
        console.log(`ok   ${name}`)
        return
      }
    } catch (e) {
      // a selector that matches nothing throws rather than returning, and a
      // missing card is the shape most of these regressions take
      thrown = e
    }
    if (waited >= deadline) {
      break
    }
    await new Promise(r => setTimeout(r, 25))
  }
  console.log(
    thrown
      ? `FAIL ${name}\n       threw ${thrown.message.split('\n')[0]}`
      : `FAIL ${name}\n       expected ${want}\n       actual   ${JSON.stringify(actual)}`,
  )
  failures++
}

const browser = await puppeteer.launch({
  protocolTimeout: 20_000,
  headless: true,
  args: ['--no-sandbox'],
})
const page = await browser.newPage()
await page.setViewport({ width: 1280, height: 900 })
const errors = []
page.on('pageerror', e => errors.push(String(e)))
page.on('console', m => {
  if (m.type() === 'error') {
    errors.push(m.text())
  }
})
await page.goto(`file://${path.join(portal, 'index.html')}`, {
  waitUntil: 'load',
})

const ids = await page.$$eval('.card', els => els.map(e => e.dataset.id))
const current = () => page.$eval('.card[data-current]', e => e.dataset.id)
const verdictOf = id =>
  page.$eval(`.card[data-id="${id}"]`, e => e.dataset.verdict)
const text = sel => page.$eval(sel, e => e.textContent)

await check('the fixture builds a card per candidate', () => ids.length, 5)

// The bar carries every control the reviewer needs and stays put while they
// scroll; a column-width panel inside the content is neither.
await check(
  'the control bar spans the window and sticks to the top',
  () =>
    page.$eval('header', e => {
      const r = e.getBoundingClientRect()
      return [
        getComputedStyle(e).position,
        r.x,
        r.width === document.documentElement.clientWidth,
      ]
    }),
  ['sticky', 0, true],
)
// A portal is a directory somebody copies to a web server, or opens off a USB
// stick. A page that reaches out for a font renders in a fallback there, and
// tells whoever hosts the font who is reading it.
await check(
  'and the page asks the network for nothing',
  () =>
    page.evaluate(() =>
      [...document.querySelectorAll('link[href],script[src],img[src]')]
        .map(e => e.getAttribute('href') ?? e.getAttribute('src'))
        .filter(u => /^(https?:)?\/\//.test(/** @type {string} */ (u))),
    ),
  [],
)

await page.keyboard.press('j')
await check('j puts the cursor on the first card', current, ids[0])
await page.keyboard.press('j')
await check('and again advances one', current, ids[1])
await page.keyboard.press('k')
await check('k goes back', current, ids[0])
await page.keyboard.press('k')
await check('and stops at the top rather than wrapping', current, ids[0])

await page.keyboard.press('1')
await check(
  '1 keeps the card under the cursor',
  () => verdictOf(ids[0]),
  'keep',
)
await check(
  'and its button reads pressed',
  () =>
    page.$eval('.card[data-current] .verdicts button[data-v="keep"]', e =>
      e.getAttribute('aria-pressed'),
    ),
  'true',
)
await check('the progress line counts it', () => text('#done'), '1 of 5 judged')
await check(
  'and the tally names it',
  () => text('#tally'),
  '1 keep · 0 needs editing · 0 reject',
)
await check(
  'the card asks its question before the answers',
  () => text('.card[data-current] .verdicts'),
  'What should happen to this model?1Keep2Needs editing3Reject0Clear',
)
await page.keyboard.press('1')
await check(
  'the same digit again leaves the answer as it is',
  () => verdictOf(ids[0]),
  'keep',
)
await page.keyboard.press('0')
await check('0 takes the answer off', () => verdictOf(ids[0]), '')
await check(
  'and Clear has nothing left to clear',
  () => page.$eval('.card[data-current] .verdicts .unanswer', e => e.disabled),
  true,
)
await check(
  'and the count comes back down',
  () => text('#done'),
  '0 of 5 judged',
)
await page.keyboard.press('3')
await check('3 rejects', () => verdictOf(ids[0]), 'reject')
await check('and the cursor has not moved', current, ids[0])

// The point of painting one card rather than rebuilding the list: a reviewer
// forty cards deep keeps their place, and the captures — 2 MB of inline base64
// in a real portal — are not thrown away and decoded again. Scroll position
// cannot show that here, since a rebuilt list of the same cards is the same
// height; the element surviving is the mechanism itself.
const held = await page.$(`.card[data-id="${ids[2]}"]`)
await page.$eval(
  `.card[data-id="${ids[2]}"] .verdicts button[data-v="edit"]`,
  e => {
    e.click()
  },
)
await check(
  'a verdict repaints the card in place',
  () => held.evaluate(e => e.isConnected),
  true,
)
await check('and the verdict landed', () => verdictOf(ids[2]), 'edit')

await page.select('#vf', 'unreviewed')
await check(
  'the unreviewed filter drops the judged cards',
  () => page.$$eval('.card', e => e.length),
  3,
)
const queue = await page.$$eval('.card', els => els.map(e => e.dataset.id))
await check(
  'and the cursor, stranded on a card the filter dropped, goes to the top of what is left',
  current,
  queue[0],
)
await page.keyboard.press('j')
await check('j takes it to the second in the queue', current, queue[1])
await page.keyboard.press('2')
await check(
  'judging that one takes it out of the list',
  () => page.$$eval('.card', e => e.length),
  2,
)
await check(
  'and the cursor closes over the gap — the card after it, not back to the top',
  current,
  queue[2],
)

// React keeps its own record of the last value it set, so assigning .value and
// firing `input` leaves it certain nothing changed and onChange never runs.
async function typeSearch(query) {
  await page.$eval(
    '#q',
    (el, v) => {
      const value = /** @type {{ set: (this: Element, v: string) => void }} */ (
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')
      )
      value.set.call(el, v)
      el.dispatchEvent(new Event('input', { bubbles: true }))
    },
    query,
  )
}

await page.select('#vf', 'all')
const oneId = ids[0]
await typeSearch(oneId)
await check(
  'the search box filters the list down',
  () => page.$$eval('.card', e => e.length),
  1,
)
await check(
  'to the card that matched',
  () => page.$eval('.card', e => e.dataset.id),
  oneId,
)
await typeSearch('no-model-is-called-this')
await check(
  'and says so when nothing matches',
  () => page.$eval('.empty', e => e.textContent.trim()),
  'No models match these filters.',
)
await typeSearch('')
await check(
  'clearing it brings the list back',
  () => page.$$eval('.card', e => e.length),
  5,
)

await page.keyboard.press('/')
await check(
  '/ focuses the search box',
  () => page.evaluate(() => /** @type {Element} */ (document.activeElement).id),
  'q',
)
await page.keyboard.type('1')
await check(
  'a digit typed there is text, not a verdict',
  () => page.$eval('#q', e => e.value),
  '1',
)
await page.keyboard.press('Escape')
await check(
  'Escape leaves the box',
  () => page.evaluate(() => /** @type {Element} */ (document.activeElement).id),
  '',
)
await typeSearch('')

// `hidden` is a UA rule, so any author `display` on .keys beats it whatever the
// specificity — reading the IDL attribute alone says "hidden" about a legend
// sitting open on the page, which is exactly what it did.
const keysShown = () =>
  page.$eval('#keys', e => getComputedStyle(e).display !== 'none')
await check('the key legend starts hidden', keysShown, false)
await page.keyboard.press('?')
await check('? shows it', keysShown, true)
await page.click('#keysbtn')
await check('and the button puts it away', keysShown, false)

const stored = () =>
  page.evaluate(() =>
    JSON.parse(
      /** @type {string} */ (
        localStorage.getItem(
          /** @type {string} */ (
            Object.keys(localStorage).find(k => k.startsWith('gene-review:'))
          ),
        )
      ),
    ),
  )
const before = await stored()
await page.reload({ waitUntil: 'load' })
await check(
  'verdicts come back from localStorage',
  async () => (await stored()).verdicts,
  before.verdicts,
)
await check(
  'and the progress line agrees',
  () => text('#done'),
  '3 of 5 judged',
)
await check(
  'and Export counts them, since no export holds them yet',
  () => text('#export'),
  'Export · 3 new',
)

// A rerun with a smaller --max keeps the portalId, so the earlier verdicts are
// still in storage. Counting them reads as more judged than there are cards.
await page.evaluate(() => {
  const k = Object.keys(localStorage).find(x => x.startsWith('gene-review:'))
  const s = JSON.parse(
    /** @type {string} */ (localStorage.getItem(/** @type {string} */ (k))),
  )
  s.verdicts['a-model-this-build-does-not-carry'] = 'keep'
  s.verdicts['nor-this-one'] = 'reject'
  localStorage.setItem(/** @type {string} */ (k), JSON.stringify(s))
})
await page.reload({ waitUntil: 'load' })
await check(
  'a verdict for a model this build has no card for is not counted',
  () => text('#done'),
  '3 of 5 judged',
)
await check(
  'and the bar stops at its own end',
  () =>
    page.$$eval('.bar span', els =>
      /** @type {HTMLElement[]} */ (els).reduce(
        (a, e) => a + Number.parseFloat(e.style.width || '0'),
        0,
      ),
    ),
  60,
)
await check(
  'but it stays in storage, for the wider rerun that has a card for it',
  async () => 'nor-this-one' in (await stored()).verdicts,
  true,
)

const tsv = [
  'model_id\tclass\tlocus\texons\tstrand\treference_genes\tverdict',
  `${ids[0]}\tx\tx\t1\t+\t\tkeep`,
  `${ids[1]}\tx\tx\t1\t+\t\treject`,
  `${ids[3]}\tx\tx\t1\t+\t\tunreviewed`,
  'some-other-model\tx\tx\t1\t+\t\tedit',
  // the same id on another chromosome is another run's model
  `${ids[4]}\tx\tchrElsewhere:1-900\t1\t+\t\tkeep`,
].join('\n')
await page.evaluate(t => {
  const dt = new DataTransfer()
  dt.items.add(
    new File([t], 'decisions.tsv', { type: 'text/tab-separated-values' }),
  )
  const input = /** @type {HTMLInputElement} */ (
    document.getElementById('importfile')
  )
  input.files = dt.files
  input.dispatchEvent(new Event('change', { bubbles: true }))
}, tsv)
await page.waitForFunction(
  () =>
    /** @type {HTMLElement} */ (document.getElementById('msg')).textContent !==
    '',
  { timeout: 5000 },
)
await check(
  'an imported verdict lands on its card',
  () => verdictOf(ids[0]),
  'keep',
)
await check(
  'and overwrites the one that was there',
  () => verdictOf(ids[1]),
  'reject',
)
await check(
  'an imported "unreviewed" leaves the answer here alone',
  () => verdictOf(ids[3]),
  'edit',
)
await check(
  'and a model of the same id somewhere else is not this one',
  () => verdictOf(ids[4]),
  '',
)
await check(
  'and the count separates the rows it could place from the rows it could not',
  () => text('#msg'),
  '2 verdicts read in, replacing yours on 1 card, 2 for models this portal does not carry.',
)

await page.click('#export')
await check('an export clears the count', () => text('#export'), 'Export')
await page.reload({ waitUntil: 'load' })
await check('and it stays clear', () => text('#export'), 'Export')

// Two tabs on one portal each used to write the whole review, so the last one
// to save took the other's answers with it.
const second = await browser.newPage()
await second.goto(page.url(), { waitUntil: 'load' })
const verdictIn = (p, id) =>
  p.$eval(`.card[data-id="${id}"]`, e => e.dataset.verdict)
const answerIn = async (p, id, v) => {
  await p.bringToFront()
  await p.click(`.card[data-id="${id}"] .verdicts button[data-v="${v}"]`)
}
await answerIn(page, ids[4], 'keep')
await check(
  'an answer in one tab shows in the other',
  () => verdictIn(second, ids[4]),
  'keep',
)
await answerIn(second, ids[3], 'reject')
await check('and back', () => verdictOf(ids[3]), 'reject')
await page.bringToFront()
await page.reload({ waitUntil: 'load' })
await check(
  'and both are still there after a reload',
  async () => [await verdictOf(ids[3]), await verdictOf(ids[4])],
  ['reject', 'keep'],
)
await second.close()

await page.focus(`.card[data-id="${ids[2]}"] .verdicts button[data-v="keep"]`)
await page.keyboard.press('Tab')
await check('tabbing into a card moves the cursor to it', current, ids[2])

// A key answers the card under the cursor, which the mouse may have scrolled
// off the screen since.
await page.evaluate(() => {
  ;/** @type {HTMLElement} */ (document.activeElement).blur()
  document.body.style.paddingBottom = '3000px'
})
await page.keyboard.press('k')
await check('the cursor goes back a card', current, ids[1])
await new Promise(resolve => {
  setTimeout(resolve, 1500)
})
await page.evaluate(() => {
  scrollTo({ top: document.body.scrollHeight, behavior: 'instant' })
})
await page.keyboard.press('1')
await check(
  'a key for a card off screen brings it back first',
  () => text('#msg'),
  'This card was off screen. Press the key again to answer it.',
)
await check('leaving its answer', () => verdictOf(ids[1]), 'reject')
await page.keyboard.press('1')
await check(
  'and answers it when pressed again',
  () => verdictOf(ids[1]),
  'keep',
)

// Reviews used to be stored by file name alone, which two runs share: those
// answers are offered, and only the reviewer can say they are of this run.
const offer = () => page.$$eval('.earlier', e => e.length)
await check('with no earlier review there is nothing to offer', offer, 0)
const startOver = () =>
  page.evaluate(id => {
    localStorage.clear()
    localStorage.setItem(
      'gene-review:test-prediction_gff3',
      JSON.stringify({ verdicts: { [id]: 'edit', gone: 'keep' } }),
    )
  }, ids[2])
await startOver()
await page.reload({ waitUntil: 'load' })
await check('an earlier review is offered', offer, 1)
await check('and not applied unasked', () => verdictOf(ids[2]), '')
await page.click('#useearlier')
await check('it lands when taken up', () => verdictOf(ids[2]), 'edit')
await page.reload({ waitUntil: 'load' })
await check('and is offered once', offer, 0)
await startOver()
await page.reload({ waitUntil: 'load' })
await page.click('#leaveearlier')
await page.reload({ waitUntil: 'load' })
await check(
  'turned down, it stays out',
  async () => [await offer(), await verdictOf(ids[2])],
  [0, ''],
)

const alerts = () => page.$$eval('.unsaved', e => e.length)
await check('a page whose saves land raises no alarm', alerts, 0)
await page.evaluate(() => {
  Storage.prototype.setItem = () => {
    throw new DOMException('full', 'QuotaExceededError')
  }
})
await page.keyboard.press('j')
await page.keyboard.press('2')
await check('and one the browser refuses to save says so', alerts, 1)

// Hydration is only clean if the string the generator rendered matches what the
// browser builds from the same data — a mismatch is a console error, and this
// is the check that sees one.
await check('the page logged nothing', () => errors, [])

// The half of this that is not React: the portal is a file, and a file that
// needs a 200 KB bundle to show its own contents is worse than one that does
// not. With scripting off the cards, the captures and the prose are all there;
// only judging them stops working.
const still = await browser.newPage()
await still.setJavaScriptEnabled(false)
await still.goto(`file://${path.join(portal, 'index.html')}`, {
  waitUntil: 'load',
})
await check(
  'every card is in the HTML with scripting off',
  () => still.$$eval('.card', els => els.length),
  ids.length,
)
await check(
  'and so is what each one says',
  () => still.$eval('.card .why', e => e.textContent.length > 0),
  true,
)
await check(
  'and the class filters, ready for the script that will bind them',
  () => still.$$eval('.filters button', els => els.length),
  5,
)
await still.close()

// A portal built with --inline-images keeps its captures in the markup and out
// of the JSON, so the client has to put them back before hydrating — otherwise
// React renders an <img> with no src over one that has it, and the picture
// disappears the moment the script runs.
const SHOT = `data:image/png;base64,${'A'.repeat(2000)}`
const inlined = path.join(tmp, 'inlined.html')
fs.writeFileSync(
  inlined,
  await renderPage({
    title: 'T',
    data: {
      portalId: 'inline-test',
      title: 'T',
      eyebrow: 'e',
      lede: 'l',
      footer: 'f',
      total: 1,
      agrees: 0,
      flagged: 1,
      tally: {},
      classes: CLASSES,
      classOrder: ['novel-locus'],
      cards: [
        {
          id: 'm1',
          cls: 'novel-locus',
          loc: 'ctgA:1-2',
          nExons: 1,
          spanKb: 1,
          strand: '+',
          genes: [],
          url: 'https://example.org/',
          img: SHOT,
        },
      ],
    },
  }),
)
const inlinePage = await browser.newPage()
const inlineErrors = []
inlinePage.on('pageerror', e => inlineErrors.push(String(e)))
inlinePage.on('console', m => {
  if (m.type() === 'error') {
    inlineErrors.push(m.text())
  }
})
await inlinePage.goto(`file://${inlined}`, { waitUntil: 'load' })
await check(
  'the capture survives hydration',
  () => inlinePage.$eval('img.shot', e => e.getAttribute('src')),
  SHOT,
)
await check('and hydrating it logged nothing', () => inlineErrors, [])
await inlinePage.close()

await browser.close()
fs.rmSync(tmp, { recursive: true, force: true })

if (failures) {
  console.log(`\n${failures} check${failures === 1 ? '' : 's'} failed`)
  process.exit(1)
}
console.log('\nall browser checks passed')
