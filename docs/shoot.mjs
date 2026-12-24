// Rebuild the README's pictures, in light mode, from the hosted Tiberius demo:
// a card of each class and a film of a review, drawn with this checkout's page
// over the demo's data and captures.
//   node docs/shoot.mjs
//   node docs/shoot.mjs only=review,novel-locus
// Needs puppeteer's Chrome, or PUPPETEER_EXECUTABLE_PATH, and ffmpeg.
import fs from 'node:fs'
import path from 'node:path'

import { launch } from 'puppeteer'

import { film, serveCurrent, settled } from './film.mjs'

const DEMO = 'https://jbrowse.org/demos/tiberius_review/'
const CARDS = {
  'merged-model': 'g14001.t1',
  'structure-conflict': 'g13516.t1',
  'novel-locus': 'g13494.t1',
  'novel-coding': 'g13951.t1',
}
const STEPS = [
  {
    says: '135 of 559 models on chr22 disagree with GENCODE',
    ms: 2600,
  },
  { key: 'j', says: 'One model runs through IL17REL and TTLL8', ms: 3000 },
  { key: '2', says: 'Needs editing', ms: 1500 },
  { key: 'j', says: "Next: neither intron is one of MICAL3's", ms: 3000 },
  { key: '2', says: 'Needs editing', ms: 1500 },
  {
    click: '[data-cls="novel-locus"]:not(article)',
    show: '.card[data-current]',
    says: 'Novel loci only: five exons, and no spliced read joins them',
    ms: 3400,
  },
  { key: '3', says: 'Reject', ms: 2600 },
]

const only = process.argv
  .slice(2)
  .find(arg => arg.startsWith('only='))
  ?.slice('only='.length)
  .split(',')
const wanted = name => !only || only.includes(name)

const out = path.join(import.meta.dirname, 'gallery')
fs.mkdirSync(out, { recursive: true })
const browser = await launch({
  executablePath: process.env.PUPPETEER_EXECUTABLE_PATH,
  args: ['--no-sandbox'],
})
async function openDemo(height) {
  // the demo's storage is its own, so the cards carry none of the film's answers
  const context = await browser.createBrowserContext()
  const page = await context.newPage()
  await page.setViewport({ width: 1180, height })
  await page.emulateMediaFeatures([
    { name: 'prefers-color-scheme', value: 'light' },
    { name: 'prefers-reduced-motion', value: 'reduce' },
  ])
  await serveCurrent(page, DEMO)
  await page.goto(DEMO, { waitUntil: 'networkidle0' })
  return page
}
try {
  if (wanted('review')) {
    await film(await openDemo(1130), STEPS, path.join(out, 'review.gif'))
  }
  if (Object.keys(CARDS).some(wanted)) {
    const page = await openDemo(1500)
    // a header that scrolls away rather than covering the card, and as much
    // room on a card's right as on its left
    await page.addStyleTag({
      content:
        'header { position: static } .card { padding-right: 15px; border-top-color: transparent }',
    })
    for (const [name, id] of Object.entries(CARDS).filter(([n]) => wanted(n))) {
      const card = /** @type {import('puppeteer').ElementHandle} */ (
        await page.$(`.card[data-id="${id}"]`)
      )
      await card.scrollIntoView()
      await settled(page)
      await card.screenshot({
        path: path.join(out, `${name}.png`),
      })
    }
  }
} finally {
  await browser.close()
}
