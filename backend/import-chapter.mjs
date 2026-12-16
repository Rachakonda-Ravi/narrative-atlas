import { parseArgs } from 'node:util';
import { basename } from 'node:path';
import { readFile } from 'node:fs/promises';
import { addChapter } from './library.mjs';

const { positionals, values } = parseArgs({ allowPositionals: true, options: {
  story: { type: 'string' },
  source: { type: 'string' },
} });
if (positionals.length !== 1) throw new Error('Usage: node backend/import-chapter.mjs <file> [--story "Story name"] [--source "Source label"]');
const [file] = positionals;
const metadata = {};
if (values.story) metadata.story = values.story;
if (values.source) metadata.sourceKind = values.source;
const { chapter, duplicate, reconverted } = await addChapter(await readFile(file), basename(file), metadata);
const outcome = reconverted ? 'Reconverted' : duplicate ? 'Already imported' : 'Imported';
console.log(`${outcome} ${chapter.title} (${chapter.wordCount} words, ${chapter.sourceKind})`);
