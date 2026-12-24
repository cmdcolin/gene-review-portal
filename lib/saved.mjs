// What a review keeps in the browser between visits, shared by every tab that
// has the portal open. gene-review-portal and variant-review-portal carry the
// same copy of this file: change both.
import { useCallback, useEffect, useRef, useState } from 'react'

const isMap = v => typeof v === 'object' && v !== null && !Array.isArray(v)

const mapOf = v => (isMap(v) ? v : {})

/**
 * What `mine` changed since `base`, over `theirs`: an entry this tab set or
 * took off wins, and every other one is as the other tab left it.
 */
export function mergeSaved(base, mine, theirs) {
  const next = { ...theirs }
  for (const key of new Set([...Object.keys(base), ...Object.keys(mine)])) {
    const was = base[key]
    const now = mine[key]
    if (isMap(now)) {
      next[key] = mergeSaved(mapOf(was), now, mapOf(theirs[key]))
    } else if (now !== was) {
      if (now === undefined) {
        delete next[key]
      } else {
        next[key] = now
      }
    }
  }
  return next
}

export function sameSaved(a, b) {
  if (!isMap(a) || !isMap(b)) {
    return a === b
  }
  const keys = Object.keys(a)
  return (
    keys.length === Object.keys(b).length &&
    keys.every(key => Object.hasOwn(b, key) && sameSaved(a[key], b[key]))
  )
}

/** The stored state, or undefined for none and for text that is no state. */
export function parseSaved(text) {
  try {
    const saved = JSON.parse(text ?? 'null')
    return isMap(saved) ? saved : undefined
  } catch {
    return undefined
  }
}

/** `at` with the time of every entry that differs between `was` and `now` */
export function stampChanges(was, now, at, time) {
  const next = { ...at }
  for (const key of new Set([...Object.keys(was), ...Object.keys(now)])) {
    if (isMap(was[key]) || isMap(now[key])) {
      next[key] = stampChanges(
        mapOf(was[key]),
        mapOf(now[key]),
        mapOf(at[key]),
        time,
      )
    } else if (was[key] !== now[key]) {
      // past the entry's own time, whatever has happened to the clock
      next[key] = Math.max(time, (at[key] ?? 0) + 1)
    }
  }
  return next
}

function newer(a, b) {
  const [mine, theirs] = [a.at ?? 0, b.at ?? 0]
  // a review from before the times has none: an answer beats no answer
  return mine === theirs
    ? b.value === undefined || (a.value !== undefined && a.value >= b.value)
      ? a
      : b
    : mine > theirs
      ? a
      : b
}

/**
 * Two copies of a review, `{ answers, at }`, entry by entry the one given last.
 * An entry with a time and no value is one that was cleared. The outcome is the
 * same in either order, so tabs that swap copies end up with one review.
 */
export function latest(a, b) {
  const answers = {}
  const at = {}
  const keys = new Set(
    [a, b].flatMap(x => [x.answers, x.at].flatMap(Object.keys)),
  )
  for (const key of keys) {
    const [x, y] = [a, b].map(copy => ({
      value: copy.answers[key],
      at: copy.at[key],
    }))
    if ([x.value, y.value, x.at, y.at].some(isMap)) {
      const both = latest(
        { answers: mapOf(x.value), at: mapOf(x.at) },
        { answers: mapOf(y.value), at: mapOf(y.at) },
      )
      answers[key] = both.answers
      at[key] = both.at
    } else {
      const last = newer(x, y)
      if (last.value !== undefined) {
        answers[key] = last.value
      }
      if (last.at) {
        at[key] = last.at
      }
    }
  }
  return { answers, at }
}

const partsOf = (saved, names) =>
  Object.fromEntries(names.map(name => [name, mapOf(saved[name])]))

const copyIn = (saved, names) => ({
  answers: partsOf(saved, names),
  at: mapOf(saved.at),
})

// Through each setter's own previous value, so an answer given but not yet
// rendered is kept.
function show({ read, answers }, was, review) {
  const next = read(review.answers)
  for (const [name, set] of Object.entries(answers)) {
    const before = mapOf(was[name])
    set(prev => {
      const value = mergeSaved(before, prev, next[name])
      return sameSaved(prev, value) ? prev : value
    })
  }
  return next
}

/**
 * Load the review saved under `key`, save `state` as it changes, and take in
 * what another tab saves.
 *
 * `answers` maps each part of the state the tabs share to its setter, and
 * `read` makes those parts fit this page. `onLoad` gets the stored state once,
 * for what is each tab's own, such as its layout. `failed` says the last write
 * did not land, so the answers live only in this page.
 *
 * A browser hands one tab's write to the next some time later, so a tab can
 * save over an answer it has not been shown. Each tab therefore holds a whole
 * copy of the review and puts back what a save of another's left out.
 */
export function useSaved({ key, state, read, answers, onLoad }) {
  const [ready, setReady] = useState(false)
  const [failed, setFailed] = useState(false)
  const page = useRef({ read, answers, onLoad })
  const tab = useRef({
    // the review as this tab knows it, answers no button here offers included
    review: { answers: {}, at: {} },
    // the part of it on the page, and the page's own settings, as last saved
    shown: {},
    settings: {},
  })

  useEffect(() => {
    page.current = { read, answers, onLoad }
  })

  useEffect(() => {
    const names = Object.keys(page.current.answers)
    try {
      const saved = parseSaved(localStorage.getItem(key)) ?? {}
      const review = copyIn(saved, names)
      tab.current = {
        review,
        shown: show(page.current, {}, review),
        settings: saved,
      }
      page.current.onLoad(saved)
    } catch {
      setFailed(true)
    }
    setReady(true)

    function onStorage(e) {
      const saved = e.key === key ? parseSaved(e.newValue) : undefined
      if (saved) {
        const { review, shown } = tab.current
        const merged = latest(review, copyIn(saved, names))
        tab.current.review = merged
        tab.current.shown = show(page.current, shown, merged)
        setFailed(!store(key, tab.current.review, names, {}, {}))
      }
    }
    addEventListener('storage', onStorage)
    return () => {
      removeEventListener('storage', onStorage)
    }
  }, [key])

  useEffect(() => {
    if (!ready) {
      return
    }
    const names = Object.keys(page.current.answers)
    const { review, shown, settings } = tab.current
    const now = partsOf(state, names)
    const own = Object.fromEntries(
      Object.entries(state).filter(([name]) => !names.includes(name)),
    )
    // held here before it is stored, so a refused write goes with the next one
    tab.current.review = {
      answers: mergeSaved(shown, now, review.answers),
      at: stampChanges(shown, now, review.at, Date.now()),
    }
    tab.current.shown = now
    const stored = store(key, tab.current.review, names, settings, own)
    if (stored) {
      tab.current = {
        review: stored,
        shown: show(page.current, now, stored),
        settings: own,
      }
    }
    setFailed(!stored)
  }, [ready, key, state])

  return { ready, failed }
}

/**
 * Save a review over the one stored, with the settings changed since `was`,
 * and return the two as one. Undefined where the browser refuses.
 */
function store(key, review, names, was, settings) {
  try {
    const saved = parseSaved(localStorage.getItem(key)) ?? {}
    const merged = latest(review, copyIn(saved, names))
    const next = {
      ...mergeSaved(was, settings, saved),
      ...merged.answers,
      at: merged.at,
    }
    if (!sameSaved(saved, next)) {
      localStorage.setItem(key, JSON.stringify(next))
    }
    return merged
  } catch {
    return undefined
  }
}

const RANGE = /^(.+):([\d,]+)-([\d,]+)$/

function rangeOf(loc) {
  const found = RANGE.exec(loc)
  return found
    ? {
        refName: found[1].toLowerCase(),
        start: Number(found[2].replaceAll(',', '')),
        end: Number(found[3].replaceAll(',', '')),
      }
    : undefined
}

/**
 * Whether two lists of `chr1:100-200` have a place in common. A caller or gene
 * finder numbers its output afresh each run, so an id met again elsewhere in
 * the genome is something else. True where either list names no place.
 */
export function sharePlace(a, b) {
  const [these, those] = [a, b].map(locs => locs.map(rangeOf).filter(Boolean))
  return (
    !these.length ||
    !those.length ||
    these.some(x =>
      those.some(
        y => x.refName === y.refName && x.start <= y.end && y.start <= x.end,
      ),
    )
  )
}

/** The stored answers a button still offers: a build may ask something else. */
export function offeredOnly(verdicts, choices) {
  const offered = new Set(choices.map(b => b.v))
  return Object.fromEntries(
    Object.entries(mapOf(verdicts)).filter(([, v]) => offered.has(v)),
  )
}

/** How many ids an import would answer or note differently from now */
export function countReplaced(pairs) {
  const ids = pairs.flatMap(([now, changes]) =>
    Object.entries(changes)
      .filter(([id, value]) => now[id] && now[id] !== value)
      .map(([id]) => id),
  )
  return new Set(ids).size
}

const SEEN_PX = 60

// a row scrolled to can land a fraction of a pixel short
const ROUNDING_PX = 2

/**
 * Whether enough of a card shows to be the one being read, below the `covered`
 * pixels at the top of the window
 */
export function inView(el, covered) {
  const { top, bottom, height } = el.getBoundingClientRect()
  return (
    Math.min(bottom, innerHeight) - Math.max(top, covered) >=
    Math.min(SEEN_PX, height) - ROUNDING_PX
  )
}

// longer than a smooth scroll takes to arrive
export const SCROLL_MS = 1000

/**
 * `act` as one function for the life of the page, always running the latest: a
 * card handed it is not drawn again because the cursor or an answer moved.
 */
export function useStable(act) {
  const held = useRef(act)
  useEffect(() => {
    held.current = act
  })
  return useCallback((...args) => held.current(...args), [])
}
