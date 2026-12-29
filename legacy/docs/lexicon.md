# English–Russian vocabulary suggestions

For a standard lookup, DiLMS first checks the [teaching examples](../apps/backend/studio/lexicon_seed.json), then the local [WikDict index](../apps/backend/studio/wikdict.zip). The studio can display these suggestions offline. A separate button starts an external dictionary lookup. DiLMS sends the word or phrase to that service only at the user's explicit request.

## Source and license

The index includes all 64,622 entries from the November 26, 2026 release of the FreeDict+WikDict English–Russian dictionary. Karl Bartel of [WikDict](https://www.wikdict.com/page/download) compiled and published the export. The dictionary draws on material from [Wiktionary](https://www.wiktionary.org/) contributors, processed by the [DBnary](https://kaiko.getalp.org/about-dbnary/) project. The dictionary is part of the [FreeDict](https://freedict.org/) project.

The source data and the adapted dictionary index are distributed under the [Creative Commons Attribution-ShareAlike 4.0 International](https://creativecommons.org/licenses/by-sa/4.0/) license. The `NOTICE.txt` file inside the archive lists the credits, sources, version, license and modifications.

The [build script](../infra/build_lexicon.py) converts TEI to JSON, strips wiki markup, removes stress marks from Russian translations, merges spelling variants and selects one complete phonetic transcription when available. The index contains 83,058 translation groups. Each group retains its own definitions. The export has no definitions for 2,384 groups.

## How lookup works

Normalizing case, whitespace, hyphens and apostrophes leaves 59,357 keys. The [lookup code](../apps/backend/studio/wikdict.py) selects one of 128 archive partitions using the CRC32 of the UTF-8 encoded key. Each process caches up to eight recently read partitions in memory.

Users see up to four distinct translations. The teaching examples come first, each available separately for practice. The index supplements them with other meanings and synonyms. Lowercase spellings and translations that occur multiple times take priority. Suggestion order does not reflect frequency in everyday speech. Compare the definition with the lesson context to choose the right meaning.

## Reproducible build

The source [TEI file](https://download.wikdict.com/dictionaries/tei/recommended/eng-rus.tei) is 34,211,898 bytes. The URL points to the recommended release, which may change over time. The build script verifies the SHA-256 checksum before parsing the XML. To reproduce this build exactly, use a saved copy of release 2026.11.26.

Run these commands from the project root using Python 3.13 and its standard library.

```sh
mkdir -p work/lexicon
curl --fail --location https://download.wikdict.com/dictionaries/tei/recommended/eng-rus.tei \
  --output work/lexicon/eng-rus.tei
python infra/build_lexicon.py work/lexicon/eng-rus.tei --output work/lexicon/rebuilt.zip
cmp apps/backend/studio/wikdict.zip work/lexicon/rebuilt.zip
```

The following SHA-256 checksums are for the build verified with Python 3.13.7 and zlib 1.2.12.

| File | SHA-256 |
| --- | --- |
| `eng-rus.tei` | `8cfcbc715f7e58580b1d3e2696c8f069fac6b3970eb2141acef3f114a659811d` |
| `wikdict.zip` | `954a2dfbd68a259bffe73e3d6e828c32e6a476c5235ac28698390df545a72758` |

The archive uses a fixed order for keys and partitions, a fixed timestamp, fixed permissions and a fixed compression level. Other zlib versions may produce different compressed bytes for identical content.

To upgrade to a new release, check the license and TEI structure. Update the version and checksum in the build script, the source attribution in the UI, this document and the [tests](../apps/backend/studio/tests/test_wikdict.py). Without `--output`, the script replaces the dictionary archive in the project. Restart the Django processes after replacement to clear the cache.
