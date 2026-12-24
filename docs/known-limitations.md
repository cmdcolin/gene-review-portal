# What this does not do

- **`--apollo-local` needs a config that loads the Apollo plugin**, and the only
  bundle that works against JBrowse 5 today is built from
  [an open Apollo branch](https://github.com/GMOD/Apollo3/pull/823), so
  https://jbrowse.org/demos/apollo3/config.json can break when that branch
  moves.
- **Edits made in local Apollo live in one browser**, and clearing site data
  loses them: see [Without a server](evidence-and-apollo.md#without-a-server).
- **A card's Apollo link carries its model in the URL.** A 58-part Tiberius
  model makes a 1,632-byte link. Nothing caps or warns about a much larger one.
- **A whole genome takes memory.** Tiberius against all of GENCODE v49, without
  `--region`, peaks at 3 GB. If Node runs out,
  `NODE_OPTIONS=--max-old-space-size=8192` allows it more.
- **GFF3 only.** A GTF is refused: `gffread in.gtf -o out.gff3 --keep-genes`
  converts one.
