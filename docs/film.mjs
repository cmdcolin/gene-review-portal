// What both repos' docs/shoot.mjs take their pictures with. This file is the
// same in variant-review-portal and gene-review-portal: change both.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { renderPage } from '../lib/page.mjs'

/**
 * Has a hosted portal's address answer with the page this checkout builds from
 * that portal's data, so a picture shows the current page over the hosted
 * images, whenever the portal was last deployed.
 */
export async function serveCurrent(page, url) {
  const res = await fetch(url)
  if (!res.ok) {
    throw new Error(`${url}: HTTP ${res.status}`)
  }
  const json = /<script[^>]*id="portal-data"[^>]*>(.*?)<\/script>/s.exec(
    await res.text(),
  )
  if (!json) {
    throw new Error(`${url} has no portal data`)
  }
  const data = JSON.parse(json[1])
  const body = await renderPage({ data, title: data.title })
  await page.setRequestInterception(true)
  page.on('request', request =>
    request.isNavigationRequest()
      ? request.respond({ contentType: 'text/html; charset=utf-8', body })
      : request.continue(),
  )
}

/** Waits for the pictures in the window to be drawn. */
export async function settled(page) {
  await page.waitForFunction(
    () =>
      [...document.images]
        .filter(img => {
          const { top, bottom } = img.getBoundingClientRect()
          // one in a closed panel has a place on the page and never loads
          return img.checkVisibility() && bottom > 0 && top < innerHeight
        })
        .every(img => img.complete && img.naturalWidth),
    { timeout: 15_000 },
  )
  await page.evaluate(
    () =>
      new Promise(resolve => {
        requestAnimationFrame(() => requestAnimationFrame(resolve))
      }),
  )
}

/**
 * Films a page being used, as a GIF: one frame a step, held for its `ms`. A
 * step presses its `key`, clicks its `click` or types its `type`, and `says`
 * captions the frame in a strip under the page. `show` scrolls to an element.
 *
 * @param {import('puppeteer').Page} page
 * @param {{ key?: string, click?: string, show?: string, says: string, ms: number }[]} steps
 * @param {string} file
 */
export async function film(page, steps, file) {
  await page.evaluate(() => {
    const strip = document.createElement('div')
    strip.id = 'film-caption'
    strip.style.cssText =
      'position:fixed;inset:auto 0 0;height:52px;z-index:99;display:flex;align-items:center;gap:14px;padding:0 20px;background:#1f2937;color:#fff;font:20px system-ui,sans-serif'
    document.body.append(strip)
  })
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'review-film-'))
  try {
    const frames = []
    for (const [i, { key, click, show, says, ms }] of steps.entries()) {
      if (key) {
        await page.keyboard.press(
          /** @type {import('puppeteer').KeyInput} */ (key),
        )
      }
      if (click) {
        await page.click(click)
      }
      await page.evaluate(
        (cap, text, target) => {
          const strip = /** @type {HTMLElement} */ (
            document.querySelector('#film-caption')
          )
          const keycap = document.createElement('kbd')
          keycap.textContent = cap
          keycap.style.cssText =
            'font:600 20px ui-monospace,monospace;color:#111;background:#fff;border-radius:5px;padding:3px 12px'
          strip.replaceChildren(...(cap ? [keycap] : []), text)
          if (target) {
            document.querySelector(target)?.scrollIntoView()
            // out from under the header, which stays at the top
            scrollBy(0, -(document.querySelector('header')?.offsetHeight ?? 0))
          }
        },
        key ?? '',
        says,
        show,
      )
      await settled(page)
      const frame = path.join(dir, `${i}.png`)
      await page.screenshot({
        path: frame,
      })
      frames.push(`file '${frame}'\nduration ${ms / 1000}`)
    }
    // the concat demuxer drops the last duration unless a file follows it
    const list = path.join(dir, 'frames.txt')
    fs.writeFileSync(
      list,
      [...frames, frames.at(-1)?.split('\n')[0]].join('\n'),
    )
    const palette =
      'split[a][b];[a]palettegen=stats_mode=full[p];[b][p]paletteuse=dither=none:diff_mode=rectangle'
    execFileSync(
      'ffmpeg',
      `-v error -y -f concat -safe 0 -i`
        .split(' ')
        .concat(list, '-vf', palette, '-fps_mode', 'passthrough', file),
      { stdio: 'inherit' },
    )
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}
