// Compare a prediction GFF against a reference annotation and put every
// predicted transcript in exactly one class.
//
// The comparison is at EXON level against SAME-STRAND genes. Span overlap is
// the obvious test and it is wrong: a gene nested in another gene's intron on
// the opposite strand overlaps its whole span and shares no exon, so a span
// test reports a perfectly good prediction as a two-gene fusion.
import { readGff } from './gff.mjs'

export const CLASSES = {
  merge: {
    label: 'Merged model',
    why: 'One prediction covers two separate reference genes.',
    action: 'Split into two models',
  },
  'structure-conflict': {
    label: 'Structure conflict',
    why: 'Covers one reference gene but shares none of its splice junctions.',
    action: 'Check exon structure',
  },
  'novel-locus': {
    label: 'Novel locus',
    why: 'Predicted where the reference annotates nothing at all.',
    action: 'Assess, then create',
  },
  'novel-coding': {
    label: 'Novel coding',
    why: 'Predicted coding where the reference has only non-coding annotation.',
    action: 'Assess coding potential',
  },
  agrees: {
    label: 'Agrees',
    why: 'Shares splice junctions with a reference gene.',
    action: 'No action',
  },
}

const overlaps = (a, b) => a.start < b.end && b.start < a.end

// Introns as pairs rather than as a set of strings, because a card that says a
// splice site moved is only actionable once it says by how far.
function introns(exons) {
  const s = exons.toSorted((x, y) => x.start - y.start)
  return s.slice(1).map((e, i) => ({ start: s[i].end, end: e.start }))
}

const key = j => `${j.start}-${j.end}`

// A gene's junctions are the UNION of its transcripts' introns. Sorting every
// isoform's exons into one list and joining consecutive pairs is the obvious
// shortcut and it invents junctions no transcript has: across RANBP1's 13
// isoforms it matched none of Tiberius's five correct junctions, and 18 of the
// 21 structure conflicts it reported on chr22 were that arithmetic rather than
// the prediction.
const geneJunctions = (txs, exonsByTx) =>
  new Set(txs.flatMap(t => introns(exonsByTx.get(t) ?? []).map(key)))

const signed = n => (n > 0 ? `+${n}` : String(n))

const widest = (list, of) => list.reduce((a, b) => (of(b) > of(a) ? b : a))

const nearest = (list, of) =>
  list.reduce((a, b) => (Math.abs(of(b)) < Math.abs(of(a)) ? b : a))

// Which of a handful of disagreements this one is. The class tells a reviewer
// that a model and the reference differ; this tells them what the edit is, and
// a splice site that moved 12 bp and an intron cut through the middle of a
// reference exon are the same class and completely different edits.
function describe(j, refIntrons, refExons, strand) {
  // Ahead of the splice-site tests on purpose. An intron that jumps a whole
  // reference exon lands on two real splice sites, one of them usually a donor
  // the reference also uses, and asking about the donor first reports an exon
  // skip as a splice site 900 bp out of place.
  const skipped = refExons.filter(e => j.start <= e.start && e.end <= j.end)
  if (skipped.length) {
    const n = skipped.length
    return {
      kind: 'skips',
      skipped: n,
      label: `skips-${n}-exon${n > 1 ? 's' : ''}`,
    }
  }
  const sharesStart = refIntrons.filter(r => r.start === j.start)
  const sharesEnd = refIntrons.filter(r => r.end === j.end)
  // Both ends are splice sites the reference uses and this pairing of them is
  // not — an isoform the reference does not carry, rather than a site in the
  // wrong place.
  if (sharesStart.length && sharesEnd.length) {
    return { kind: 'pairing', label: 'unannotated-pairing' }
  }
  // The donor is the intron's 5' end, which is its genomic START on the plus
  // strand and its genomic END on the minus one. Naming the two sites by
  // genomic position instead calls every minus-strand model's moved donor an
  // acceptor, and an annotator reads that as the other end of the intron.
  const atStart = strand === '-' ? 'acceptor' : 'donor'
  const atEnd = strand === '-' ? 'donor' : 'acceptor'
  if (sharesEnd.length) {
    const shift = nearest(sharesEnd, r => r.start - j.start).start - j.start
    return { kind: atStart, shift, label: `${atStart}${signed(shift)}` }
  }
  if (sharesStart.length) {
    const shift = nearest(sharesStart, r => r.end - j.end).end - j.end
    return { kind: atEnd, shift, label: `${atEnd}${signed(shift)}` }
  }
  if (refExons.some(e => e.start < j.start && j.end < e.end)) {
    return { kind: 'in-exon', label: 'intron-in-exon' }
  }
  const over = refIntrons.filter(r => overlaps(r, j))
  if (over.length) {
    const r = widest(
      over,
      x => Math.min(x.end, j.end) - Math.max(x.start, j.start),
    )
    const shift = r.start - j.start
    return {
      kind: 'shifted',
      shift,
      acceptorShift: r.end - j.end,
      label: `shifted${signed(shift)}`,
    }
  }
  return { kind: 'novel', label: 'novel-intron' }
}

// Gencode and most reference GFFs put the readable name on gene_name; fall back
// through Name and ID so a plain GFF still labels.
const geneName = f =>
  f.attrs.gene_name ??
  f.attrs.Name ??
  f.attrs.gene_id ??
  f.attrs.ID ??
  'unnamed'

// Ensembl types a non-coding gene `ncRNA_gene` and NCBI a pseudogene
// `pseudogene`, so the type is what says it where no attribute does
const isGene = type =>
  type === 'gene' || type === 'pseudogene' || type.endsWith('_gene')

const geneType = f =>
  f.attrs.gene_type ??
  f.attrs.biotype ??
  f.attrs.gene_biotype ??
  (f.type === 'gene' || f.type === 'protein_coding_gene'
    ? 'protein_coding'
    : f.type)

// An id is one contig's: per-chromosome runs of a gene finder joined into one
// file each number their models from g1.
const keyOf = (f, id) => `${f.refName}\t${id}`

const geneId = g => keyOf(g, g.attrs.ID ?? g.attrs.gene_id ?? geneName(g))

// A readthrough gene (CHKB-CPT1B) is the reference's own fused model, so a
// prediction covering it and one of its halves is not a merge.
const isReadthrough = names =>
  names.some(
    n =>
      n.includes('-') && names.some(m => m !== n && n.split('-').includes(m)),
  )

const isBlock = type => type === 'exon' || type === 'CDS'

// GFF3 lets one exon line belong to several transcripts, which is how a shared
// first exon is written once rather than per isoform. Reading Parent whole makes
// "t1,t2" a transcript of its own and leaves both real ones an exon short.
const parents = f => (f.attrs.Parent ?? []).map(id => keyOf(f, id))

// Plenty of annotation files carry CDS and no exon at all (volvox's test GFF,
// and some AUGUSTUS/BRAKER output). Prefer exon where a model has them and fall
// back to CDS per model, rather than mixing the two within one comparison.
function blocksByParent(features) {
  const exon = new Map()
  const cds = new Map()
  for (const f of features) {
    const bucket = f.type === 'exon' ? exon : f.type === 'CDS' ? cds : null
    if (!bucket) {
      continue
    }
    for (const k of parents(f)) {
      if (!bucket.has(k)) {
        bucket.set(k, [])
      }
      bucket.get(k).push(f)
    }
  }
  const out = new Map()
  for (const k of new Set([...exon.keys(), ...cds.keys()])) {
    out.set(k, exon.get(k)?.length ? exon.get(k) : (cds.get(k) ?? []))
  }
  return out
}

// blocksByParent collapses exon and CDS into one list, which is what the
// junction comparison wants. Rebuilding a model elsewhere needs both, and needs
// CDS phase, so this keeps them apart.
function partsByParent(features) {
  const out = new Map()
  for (const f of features) {
    if (!isBlock(f.type)) {
      continue
    }
    for (const k of parents(f)) {
      if (!out.has(k)) {
        out.set(k, [])
      }
      out.get(k).push(f)
    }
  }
  for (const list of out.values()) {
    list.sort((a, b) => a.start - b.start || a.type.localeCompare(b.type))
  }
  return out
}

// Parts of a transcript that carry no exon. The rest of what sits between a gene
// and its exons is a transcript, whatever it is typed: `lnc_RNA`, `tRNA`,
// `V_gene_segment`.
const NOT_TRANSCRIPT = /UTR$|codon|^intron$|Selenocysteine|region$/i

const isTranscript = type => type === 'transcript' || type === 'mRNA'

const ownId = f => f.attrs.ID ?? f.attrs.Name

const some = names => {
  const shown = [...names].slice(0, 3).join(', ')
  return names.size > 3 ? `${shown}, …` : shown
}

// `chr1` and `1`, `chrM` and `MT`: one contig by two conventions
const spelling = name =>
  name.replace(/^chr/i, '').toLowerCase().replace(/^mt$/, 'm')

/**
 * The predicted models: every transcript with exons or CDS, and a gene that
 * holds its CDS itself. A model whose id is on more than one contig has the
 * contig added, since a verdict and a capture are kept by id.
 */
function predictedModels(features, blocks) {
  const inGene = new Set(
    features.filter(f => isTranscript(f.type)).flatMap(parents),
  )
  const holdsCds = new Set(
    features.filter(f => f.type === 'CDS').flatMap(parents),
  )
  const models = features.filter(
    f =>
      blocks.get(keyOf(f, ownId(f)))?.length &&
      (isTranscript(f.type) ||
        // a pseudogene holds its exons itself too, and predicts no protein
        (holdsCds.has(keyOf(f, ownId(f))) && !inGene.has(keyOf(f, ownId(f))))),
  )
  const contigsOf = new Map()
  for (const f of models) {
    const id = ownId(f)
    contigsOf.set(id, (contigsOf.get(id) ?? new Set()).add(f.refName))
  }
  return models.map(f => {
    const id = ownId(f)
    return {
      ...f,
      key: keyOf(f, id),
      id: contigsOf.get(id).size > 1 ? `${id}@${f.refName}` : id,
    }
  })
}

/**
 * `aliases` maps a contig's names to one of them, from `readAliases`, for an
 * annotation that says `22` where the prediction says `chr22`. `assembly` is the
 * contigs of the genome, where known. `sliceOf` is every contig of a remote
 * reference that `referenceFile` holds the asked-for part of. The names are what
 * to call the two files in a message.
 *
 * @param {object} options
 * @param {string} options.predictionFile
 * @param {string} options.referenceFile
 * @param {Iterable<string> | null} [options.refNames]
 * @param {Map<string, string>} [options.aliases]
 * @param {string[]} [options.assembly]
 * @param {string[]} [options.sliceOf]
 * @param {string} [options.predictionName]
 * @param {string} [options.referenceName]
 * @param {(message: string) => void} [options.warn]
 */
export async function classify({
  predictionFile,
  referenceFile,
  refNames,
  aliases = new Map(),
  assembly,
  sliceOf,
  predictionName = predictionFile,
  referenceName = referenceFile,
  warn = console.warn,
}) {
  const contigOf = name => aliases.get(name) ?? name
  const asked = refNames && new Set([...refNames].map(contigOf))
  const keep = refName => (asked ? asked.has(contigOf(refName)) : true)

  // The prediction is read whole, so that an id met on two contigs is known for
  // one whichever --region is asked for.
  const { features: predFeatures, contigs: predContigs } = await readGff(
    predictionFile,
    type => isBlock(type) || isTranscript(type) || isGene(type),
  )
  const predExons = blocksByParent(predFeatures)
  const allModels = predictedModels(predFeatures, predExons)
  if (!allModels.length) {
    throw new Error(
      `${predictionName} has no gene model: it needs mRNA or transcript features with exon or CDS features whose Parent names them`,
    )
  }
  const transcripts = allModels.filter(t => keep(t.refName))
  // nothing is left out, and no contig is partial, unless refNames says so
  if (!transcripts.length) {
    throw new Error(
      `${predictionName} has no gene model on --region ${[.../** @type {Iterable<string>} */ (refNames)].join(', ')}. It names its contigs ${some(predContigs)}.`,
    )
  }

  let refGenes = 0
  const { features: refRaw, contigs: refContigs } = await readGff(
    referenceFile,
    (type, refName) => {
      refGenes += isGene(type) ? 1 : 0
      return NOT_TRANSCRIPT.test(type) ? false : keep(refName)
    },
  )
  // read under the contig names the prediction uses
  const refFeatures = refRaw.map(f => ({ ...f, refName: contigOf(f.refName) }))
  checkContigs(new Set(sliceOf ?? refContigs))
  if (!refGenes) {
    const message = `${referenceName} has no gene feature`
    if (!sliceOf) {
      throw new Error(message)
    }
    // the truth about some contigs
    warn(`${message} on ${[...(refNames ?? [])].join(', ')}`)
  }

  // Two spellings of one contig read as a contig the reference knows nothing of,
  // and every model on it as a novel locus.
  function checkContigs(named) {
    const known = new Set([...named].map(contigOf))
    const lacking = transcripts.filter(t => !known.has(contigOf(t.refName)))
    const bare = new Set(lacking.map(t => t.refName))
    const respelled = new Map([...named].map(name => [spelling(name), name]))
    const twin = [...bare].find(name => respelled.has(spelling(name)))
    if (twin !== undefined) {
      throw new Error(
        `the prediction says ${twin} and the reference ${respelled.get(spelling(twin))}. Give --aliases a table of the two spellings.`,
      )
    }
    const inAssembly = assembly && new Set(assembly.map(contigOf))
    const shared = [...predContigs].some(p => known.has(contigOf(p)))
    if (
      named.size &&
      !shared &&
      !(inAssembly && [...known].some(name => inAssembly.has(name)))
    ) {
      throw new Error(
        `the prediction and the reference share no contig name: ${some(predContigs)} against ${some(named)}. Give --aliases a table of the two spellings.`,
      )
    }
    if (lacking.length) {
      warn(
        `${lacking.length} of ${transcripts.length} models are on contigs the reference has nothing on (${some(bare)}), and read as novel loci`,
      )
    }
  }

  const genes = refFeatures.filter(f => isGene(f.type))
  const geneIds = new Set(genes.map(geneId))

  // exon -> transcript -> gene, whatever the transcript is typed, and by way of
  // a primary transcript for an miRNA. Keying an exon by a name attribute of its
  // own works on Gencode, which repeats gene_name on every line, and silently
  // collapses every exon in a plain GFF3 into one bucket.
  const parentOf = new Map()
  for (const f of refFeatures) {
    if (!isBlock(f.type) && f.attrs.ID && f.attrs.Parent) {
      parentOf.set(keyOf(f, f.attrs.ID), parents(f)[0])
    }
  }
  function geneAbove(tx) {
    const seen = new Set()
    let at = tx
    while (at !== undefined && !geneIds.has(at) && !seen.has(at)) {
      seen.add(at)
      at = parentOf.get(at)
    }
    return geneIds.has(at) ? at : tx
  }
  // Keyed by TRANSCRIPT, then grouped: an exon may hang off the transcript, or
  // straight off the gene, and either way a gene's junctions have to be read one
  // isoform at a time.
  const exonsByTx = blocksByParent(refFeatures)
  const txsOfGene = new Map()
  for (const tx of exonsByTx.keys()) {
    const g = geneAbove(tx)
    if (!txsOfGene.has(g)) {
      txsOfGene.set(g, [])
    }
    txsOfGene.get(g).push(tx)
  }
  if (genes.length && ![...txsOfGene.keys()].some(id => geneIds.has(id))) {
    const message = `${referenceName} has genes and no exon or CDS whose Parent leads to one`
    // a pseudogene alone on a small contig has none, and is no broken file
    if (!refNames) {
      throw new Error(`${message}, so there is nothing to compare with`)
    }
    warn(`${message} on ${[...refNames].join(', ')}`)
  }
  const exonsByGene = new Map(
    [...txsOfGene].map(([g, txs]) => [
      g,
      txs.flatMap(t => exonsByTx.get(t) ?? []),
    ]),
  )

  const geneRecord = new Map()
  for (const g of genes) {
    const id = geneId(g)
    const prev = geneRecord.get(id)
    if (!prev || g.end - g.start > prev.end - prev.start) {
      geneRecord.set(id, {
        id,
        name: geneName(g),
        start: g.start,
        end: g.end,
        strand: g.strand,
        type: geneType(g),
        refName: g.refName,
      })
    }
  }

  const byContig = new Map()
  for (const g of genes) {
    if (!byContig.has(g.refName)) {
      byContig.set(g.refName, [])
    }
    byContig.get(g.refName).push(g)
  }
  for (const list of byContig.values()) {
    list.sort((a, b) => a.start - b.start)
  }

  const predParts = partsByParent(predFeatures)

  const rows = []
  for (const t of transcripts) {
    const { id } = t
    const exons = predExons.get(t.key)
    const near = (byContig.get(contigOf(t.refName)) ?? []).filter(g =>
      overlaps(t, g),
    )
    const touched = near.filter(g => {
      const ge = exonsByGene.get(geneId(g)) ?? []
      return exons.some(te => ge.some(e => overlaps(te, e)))
    })

    const sameStrandCoding = [
      ...new Set(
        touched
          .filter(
            g => geneType(g) === 'protein_coding' && g.strand === t.strand,
          )
          .map(geneId),
      ),
    ]

    const predIntrons = introns(exons)
    const refJunctions = geneJunctions(
      sameStrandCoding.flatMap(g => txsOfGene.get(g) ?? []),
      exonsByTx,
    )
    const shared = predIntrons.filter(j => refJunctions.has(key(j))).length

    let cls
    if (touched.length === 0) {
      cls = 'novel-locus'
    } else if (sameStrandCoding.length === 0) {
      cls = 'novel-coding'
    } else if (sameStrandCoding.length > 1) {
      cls = 'merge'
    } else {
      cls =
        predIntrons.length > 0 && shared === 0 ? 'structure-conflict' : 'agrees'
    }

    const recs = sameStrandCoding.map(n => geneRecord.get(n)).filter(Boolean)
    // Overlapping same-strand genes are a fact about the reference, not a
    // prediction error, so only a fusion of genes that miss each other counts.
    const disjoint =
      recs.length >= 2 &&
      !isReadthrough(recs.map(r => r.name)) &&
      recs.every((a, i) => recs.every((b, j) => i === j || !overlaps(a, b)))
    if (cls === 'merge' && !disjoint) {
      cls = 'agrees'
    }

    // Where an annotator cuts a merged model: the intergenic space between the
    // genes it ran together. Not an intron of the model — a merge can put an
    // exon in the gap, and then no single junction crosses it.
    const gaps = []
    if (cls === 'merge') {
      const sorted = recs.toSorted((a, b) => a.start - b.start)
      for (let i = 1; i < sorted.length; i++) {
        const start = sorted[i - 1].end
        const end = sorted[i].start
        if (end > start) {
          gaps.push({ start, end })
        }
      }
    }
    const gapBp = gaps.length
      ? Math.max(...gaps.map(g => g.end - g.start))
      : null

    // Computed for every model with a coding gene to compare against, agreeing
    // ones included: a model that shares four junctions out of five is filed as
    // `agrees` and still carries one real splice-site edit, and conflicts.bed is
    // where that becomes visible. A model with no such gene has nothing to
    // disagree WITH, so its finding is its span rather than its introns.
    const refIntrons = sameStrandCoding
      .flatMap(g => txsOfGene.get(g) ?? [])
      .flatMap(tx => introns(exonsByTx.get(tx) ?? []))
    const refExons = [
      ...new Map(
        sameStrandCoding
          .flatMap(g => exonsByGene.get(g) ?? [])
          .map(e => [key(e), e]),
      ).values(),
    ]
    const conflicts = sameStrandCoding.length
      ? predIntrons.flatMap((j, i) =>
          refJunctions.has(key(j))
            ? []
            : [
                {
                  index: i + 1,
                  of: predIntrons.length,
                  start: j.start,
                  end: j.end,
                  ...describe(j, refIntrons, refExons, t.strand),
                },
              ],
        )
      : []

    rows.push({
      id,
      refName: t.refName,
      start: t.start,
      end: t.end,
      strand: t.strand,
      span: t.end - t.start,
      nExons: exons.length,
      cls,
      genes:
        cls === 'merge'
          ? recs.map(r => r.name)
          : [...new Set(touched.map(geneName))].slice(0, 3),
      gapBp,
      gaps,
      sharedJunctions: shared,
      conflicts,
      parts: (predParts.get(t.key) ?? []).map(f => ({
        type: f.type,
        start: f.start,
        end: f.end,
        phase: f.phase,
      })),
    })
  }

  const tally = {}
  for (const r of rows) {
    tally[r.cls] = (tally[r.cls] ?? 0) + 1
  }
  return { rows, tally, total: rows.length }
}

// One line per place a model and the reference actually differ. A card can only
// show the models the portal picked; this is every disagreement on the contig,
// in a format bedtools and any other browser already read.
export function conflictBed(rows) {
  const out = []
  for (const r of rows) {
    const add = (start, end, what) =>
      out.push([r.refName, start, end, `${r.id}:${what}`, 0, r.strand])
    if (r.cls === 'merge') {
      // The finding is the cut, not the junctions either side of it
      for (const g of r.gaps) {
        add(g.start, g.end, 'split')
      }
    } else if (r.cls === 'novel-locus' || r.cls === 'novel-coding') {
      add(r.start, r.end, r.cls)
    } else {
      // An intron of zero or negative length means the model's own exons
      // overlap, which tabix rejects and which would take the build down with it
      for (const gap of r.conflicts.filter(c => c.end > c.start)) {
        add(gap.start, gap.end, gap.label)
      }
    }
  }
  out.sort(
    (a, b) =>
      String(a[0]).localeCompare(String(b[0])) || a[1] - b[1] || a[2] - b[2],
  )
  const header = [
    '#chrom\tstart\tend\tname\tscore\tstrand',
    '# name is <predicted transcript>:<what disagrees>. donor+N / acceptor+N give',
    '# the bp the reference splice site sits away from the predicted one.',
  ]
  return `${[...header, ...out.map(l => l.join('\t'))].join('\n')}\n`
}
