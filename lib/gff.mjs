// Read a GFF3 a chunk at a time. GENCODE unpacks to 3 GB, several times what one
// string can hold.
import fs from 'node:fs'
import { StringDecoder } from 'node:string_decoder'
import zlib from 'node:zlib'

const CHUNK = 1 << 20

/** The lines of a file, plain or gzipped, a batch per chunk read. */
async function* lineBatches(file) {
  const raw = fs.createReadStream(file, { highWaterMark: CHUNK })
  const text = file.endsWith('.gz')
    ? raw.pipe(zlib.createGunzip({ chunkSize: CHUNK }))
    : raw
  raw.on('error', error => {
    text.destroy(error)
  })
  const decoder = new StringDecoder('utf8')
  let rest = ''
  try {
    for await (const chunk of text) {
      const lines = (rest + decoder.write(chunk)).split('\n')
      // split gives one line at least
      rest = /** @type {string} */ (lines.pop())
      yield lines
    }
    yield [rest + decoder.end()]
  } catch (/** @type {any} */ error) {
    // zlib does not say which file it could not read
    throw `${error.code}`.startsWith('Z_')
      ? new Error(`${file}: ${error.message}`, { cause: error })
      : error
  } finally {
    raw.destroy()
  }
}

// A slice of a longer string keeps the whole of it in memory, here a megabyte
// of file for every name kept.
const detach = s => (s.length > 12 ? Buffer.from(s).toString() : s)

// `Note=95% identity` is no percent-encoding, and is what its author meant
function decode(value) {
  if (!value.includes('%')) {
    return value
  }
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

// what the comparison reads, out of the thirty GENCODE writes on every line
const ATTRIBUTES = new Set([
  'ID',
  'Parent',
  'Name',
  'gene_name',
  'gene_id',
  'gene_type',
  'biotype',
  'gene_biotype',
])

// a list's commas are its own, and one inside a name is written %2C
const parentsIn = list =>
  list.split(',').filter(Boolean).map(decode).map(detach)

function attrs(column) {
  const o = {}
  for (const kv of column.split(';')) {
    const i = kv.indexOf('=')
    const name = i > 0 ? kv.slice(0, i).trim() : ''
    const value = ATTRIBUTES.has(name) ? kv.slice(i + 1).trim() : ''
    if (value) {
      o[name] = name === 'Parent' ? parentsIn(value) : detach(decode(value))
    }
  }
  return o
}

const PARENT = /(?:^|;)\s*Parent=([^;]*)/

// Of an exon, only whose it is: there are millions, and GENCODE repeats the
// whole gene on each.
function parentOnly(column) {
  const list = PARENT.exec(column)?.[1].trim()
  return list ? { Parent: parentsIn(list) } : {}
}

const GTF_ATTRIBUTES = /^\s*\w+ "/

function refuseGtf(file, column) {
  if (GTF_ATTRIBUTES.test(column)) {
    throw new Error(
      `${file} is GTF, and this reads GFF3. Convert it first: gffread ${file} -o out.gff3 --keep-genes`,
    )
  }
}

/**
 * The features of a GFF3 that `wanted(type, refName)` asks for, in interbase
 * coordinates, and the name of every contig the file has a feature on.
 *
 * @param {string} file
 * @param {(type: string, refName: string) => boolean} [wanted]
 */
export async function readGff(file, wanted = () => true) {
  const features = []
  const contigs = new Set()
  let last
  for await (const lines of lineBatches(file)) {
    for (const line of lines) {
      if (line.startsWith('##FASTA') || line.startsWith('>')) {
        return { features, contigs }
      }
      if (!line || line.startsWith('#')) {
        continue
      }
      const f = line.split('\t')
      if (f.length < 9) {
        continue
      }
      if (f[0] !== last) {
        last = contigs.has(f[0]) ? f[0] : detach(f[0])
        contigs.add(last)
        refuseGtf(file, f[8])
      }
      if (wanted(f[2], last)) {
        const isBlock = f[2] === 'exon' || f[2] === 'CDS'
        const read = isBlock ? parentOnly(f[8]) : attrs(f[8])
        // AUGUSTUS writes a bare `g1` on a GTF's genes and spells out its exons
        if (isBlock && !read.Parent) {
          refuseGtf(file, f[8])
        }
        features.push({
          refName: last,
          type: detach(f[2]),
          start: +f[3] - 1,
          end: +f[4],
          strand: f[6],
          phase: f[7] === '.' ? undefined : +f[7],
          attrs: read,
        })
      }
    }
  }
  return { features, contigs }
}

/**
 * Every name in a refName alias table to the first of its line, which is how
 * JBrowse reads one.
 */
export function readAliases(text) {
  const names = new Map()
  for (const line of text.split(/\r?\n/)) {
    const [first, ...rest] = line.split('\t').map(n => n.trim())
    if (first && !first.startsWith('#')) {
      // a name two contigs lay claim to tells neither from the other
      for (const name of [first, ...rest]) {
        if (name && !names.has(name)) {
          names.set(name, first)
        }
      }
    }
  }
  return names
}
