# gene-review-portal

Turn a gene prediction, a reference annotation and a genome into a **static
review portal**: a page of the predicted models that disagree with the
reference, each with a JBrowse screenshot of the locus, a verdict, and a link
that opens the same view live.

Live view:

- [Tiberius on human chr22](https://jbrowse.org/demos/tiberius_review/), read
  against GENCODE 49

[![A review of the Tiberius models by keyboard: a merged model and a structure conflict marked Needs editing, then the queue filtered to novel loci and the first one rejected](docs/gallery/review.gif)](https://jbrowse.org/demos/tiberius_review/)

A gene finder returns tens of thousands of models and no way to tell which are
wrong. Comparing them against an existing annotation sorts the disagreements
into four kinds, and only those need a person.

```bash
gene-review-portal \
  --prediction tiberius.gff3 \
  --reference gencode.v49.gff3 \
  --fasta GRCh38.fa \
  --rnaseq rnaseq.bam --rnaseq-height 170 --height 920 \
  --assembly hg38 --region chr22 \
  --with-app --out ./portal

npx serve ./portal
```

## Install

```bash
git clone https://github.com/cmdcolin/gene-review-portal
cd gene-review-portal
pnpm install
npm link               # gene-review-portal
npm i -g @jbrowse/cli  # jbrowse, for --with-app
```

It also needs `bgzip`, `tabix` and `samtools` on the PATH.
[`@jbrowse/capture`](https://www.npmjs.com/package/@jbrowse/capture) takes the
screenshots; `--no-capture` builds the same page with links and no pictures.

## Gallery

A card of each class from the Tiberius review. Click a picture to open its locus
live in JBrowse.

<table>
<tr><td width="50%"><a href="https://jbrowse.org/code/jb2/main/?config=https%3A%2F%2Fjbrowse.org%2Fdemos%2Ftiberius_review%2Fconfig.json&amp;session=spec-%7B%22views%22%3A%5B%7B%22type%22%3A%22LinearGenomeView%22%2C%22assembly%22%3A%22hg38%22%2C%22loc%22%3A%22chr22%3A49971949-50083212%22%2C%22tracks%22%3A%5B%22prediction%22%2C%22conflicts%22%2C%22reference_annotation%22%2C%22rnaseq_1%22%2C%22rnaseq_2%22%5D%7D%5D%7D"><img src="docs/gallery/merged-model.png" alt="A merged model card: one 29-exon Tiberius model over GENCODE's IL17REL and TTLL8, the Disagreements track marking the 5.8 kb gap between the two genes where the model should be split" width="100%"></a><br>Merged model: IL17REL and TTLL8 in one</td><td width="50%"><a href="https://jbrowse.org/code/jb2/main/?config=https%3A%2F%2Fjbrowse.org%2Fdemos%2Ftiberius_review%2Fconfig.json&amp;session=spec-%7B%22views%22%3A%5B%7B%22type%22%3A%22LinearGenomeView%22%2C%22assembly%22%3A%22hg38%22%2C%22loc%22%3A%22chr22%3A17869251-18039469%22%2C%22tracks%22%3A%5B%22prediction%22%2C%22conflicts%22%2C%22reference_annotation%22%2C%22rnaseq_1%22%2C%22rnaseq_2%22%5D%7D%5D%7D"><img src="docs/gallery/structure-conflict.png" alt="A structure conflict card in MICAL3: a three-exon model whose introns are marked shifted-199 and skips-1-exon, over RNA-seq junctions from brain and UHR that follow GENCODE's intron instead" width="100%"></a><br>Structure conflict: neither intron is one of MICAL3's</td></tr>
<tr><td width="50%"><a href="https://jbrowse.org/code/jb2/main/?config=https%3A%2F%2Fjbrowse.org%2Fdemos%2Ftiberius_review%2Fconfig.json&amp;session=spec-%7B%22views%22%3A%5B%7B%22type%22%3A%22LinearGenomeView%22%2C%22assembly%22%3A%22hg38%22%2C%22loc%22%3A%22chr22%3A16543145-16548567%22%2C%22tracks%22%3A%5B%22prediction%22%2C%22conflicts%22%2C%22reference_annotation%22%2C%22rnaseq_1%22%2C%22rnaseq_2%22%5D%7D%5D%7D"><img src="docs/gallery/novel-locus.png" alt="A novel locus card: a five-exon model where the GENCODE track is empty, with a few unspliced RNA-seq reads and no junction" width="100%"></a><br>Novel locus: five exons and no spliced read</td><td width="50%"><a href="https://jbrowse.org/code/jb2/main/?config=https%3A%2F%2Fjbrowse.org%2Fdemos%2Ftiberius_review%2Fconfig.json&amp;session=spec-%7B%22views%22%3A%5B%7B%22type%22%3A%22LinearGenomeView%22%2C%22assembly%22%3A%22hg38%22%2C%22loc%22%3A%22chr22%3A42571824-42584909%22%2C%22tracks%22%3A%5B%22prediction%22%2C%22conflicts%22%2C%22reference_annotation%22%2C%22rnaseq_1%22%2C%22rnaseq_2%22%5D%7D%5D%7D"><img src="docs/gallery/novel-coding.png" alt="A novel coding card at RRP7BP: an eight-exon model matching GENCODE's non-coding exons, with RNA-seq junctions from brain and UHR across every intron" width="100%"></a><br>Novel coding: RRP7BP, a pseudogene that is transcribed</td></tr>
</table>

## Documentation

- [How a model gets flagged](docs/classification.md): the four classes and
  `conflicts.bed`
- [Reviewing](docs/reviewing.md): keys, your own question, export and import,
  what comes out
- [Evidence and Apollo](docs/evidence-and-apollo.md): `--rnaseq`, and handing a
  flagged model to an annotation editor
- [Flags worth knowing](docs/flags.md): including `--hub` and
  `--reference-track`
- [What this does not do](docs/known-limitations.md): Apollo, link size, memory

[DEVELOPMENT.md](DEVELOPMENT.md) covers tests, screenshots and how the page is
built.

## See also

- [variant-review-portal](https://github.com/cmdcolin/variant-review-portal),
  the same review page for VCF callsets
- [Reviewing a gene prediction (Tiberius)](https://jbrowse.org/jb2/docs/tutorials/gene_prediction_review/),
  the JBrowse tutorial built on this
- [Screenshot a live view](https://jbrowse.org/jb2/docs/jbrowse-capture/), the
  `@jbrowse/capture` that takes the cards' pictures
- [Gene track](https://jbrowse.org/jb2/docs/user_guides/gene_track/) and
  [RNA-seq](https://jbrowse.org/jb2/docs/tutorials/rnaseq/) guides

gene-review-portal is an example app: its cards, keys and questions fit the
reviews it was built for. A review that needs others may be within reach of a
coding agent working from this code, which can write the bespoke cards,
questions or evidence checks your annotation calls for.

## License

Apache-2.0. Extracted from
[jbrowse-components](https://github.com/GMOD/jbrowse-components).
