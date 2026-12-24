// Rebuild the README's screenshots, in light mode. Nothing else reads them, and
// they go stale the moment the page changes, so the command that makes them is
// checked in beside them rather than living in somebody's shell history.
//
//   node docs/shoot.mjs                       # jbrowse create, needs the network
//   node docs/shoot.mjs <jbrowse-web/build>   # a build you already have
//
// The first is pnpm test's own fixture, so the models in the picture are the
// ones the suite asserts about, and the captures are a real JBrowse. The second
// is the hosted Tiberius demo. Needs puppeteer, same as test/browser.mjs.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { launch } from 'puppeteer'

const HERE = import.meta.dirname
const appDir = process.argv[2]
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gene-review-shots-'))
const fixture = path.join(tmp, 'fixture')
const portal = path.join(tmp, 'portal')

execFileSync(
  'node',
  [path.join(HERE, '..', 'test', 'make-fixture.mjs'), fixture],
  {
    stdio: 'inherit',
  },
)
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
    'fixture',
    '--title',
    'Fixture gene models',
    ...(appDir ? ['--app-dir', appDir] : ['--with-app']),
    '--width',
    '1200',
    '--height',
    '450',
    '--out',
    portal,
  ],
  { stdio: 'inherit' },
)

// 852 ends the frame on the second card's heading, with the cursor bar beside
// it — a queue rather than a single card, and no ragged cut through the middle
// of a capture.
const current = id => `.card[data-id="${id}"][data-current]`

const browser = await launch({
  headless: true,
  args: ['--no-sandbox'],
})
const lightPage = async () => {
  const page = await browser.newPage()
  await page.emulateMediaFeatures([
    { name: 'prefers-color-scheme', value: 'light' },
  ])
  await page.setViewport({ width: 1280, height: 852 })
  return page
}
const save = async (page, name) => {
  const file = path.join(HERE, name)
  await page.screenshot({ path: file })
  console.log(
    `${path.relative(process.cwd(), file)} ${fs.statSync(file).size} bytes`,
  )
  await page.close()
}
{
  const page = await lightPage()
  await page.goto(`file://${path.join(portal, 'index.html')}`, {
    waitUntil: 'load',
  })
  await page.evaluate(() => {
    localStorage.clear()
  })
  await page.reload({ waitUntil: 'load' })
  const ids = await page.$$eval('.card', els =>
    els.map((/** @type {any} */ e) => e.dataset.id),
  )
  // a queue mid-review says more than an untouched one: one card judged, the
  // progress bar carrying it, the cursor moved on. The key handlers only exist
  // once React has hydrated, and a press before that lands on nothing and is
  // gone — so each one repeats until the DOM shows it took.
  const press = async (key, landed, arg) => {
    for (let i = 0; i < 40; i++) {
      await page.keyboard.press(key)
      // half a second of polling after each press, so a landed one is seen
      // long before the loop would send a second and move the cursor twice
      for (let j = 0; j < 10; j++) {
        if (await page.evaluate(landed, arg)) {
          return
        }
        await new Promise(r => setTimeout(r, 50))
      }
    }
    throw new Error(`${key} never took effect`)
  }
  await press('j', sel => !!document.querySelector(sel), current(ids[0]))
  await press(
    '2',
    sel => document.querySelector(sel)?.dataset.verdict === 'edit',
    current(ids[0]),
  )
  await press('j', sel => !!document.querySelector(sel), current(ids[1]))
  await page.evaluate(() => {
    window.scrollTo(0, 0)
  })
  await new Promise(r => setTimeout(r, 400))
  await save(page, 'review-page.png')
}
{
  const page = await lightPage()
  await page.goto('https://jbrowse.org/demos/tiberius_review/', {
    waitUntil: 'networkidle0',
  })
  await save(page, 'review-tiberius.png')
}
await browser.close()
fs.rmSync(tmp, { recursive: true, force: true })
