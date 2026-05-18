#!/usr/bin/env node
import { writeFileSync, mkdirSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const DATA_DIR = join(__dirname, '..', 'data');
const OUT_FILE = join(DATA_DIR, 'mcp.txt');
const URL = 'https://raw.githubusercontent.com/buefy/buefy/dev/mcp.txt';

mkdirSync(DATA_DIR, { recursive: true });

console.log(`Fetching ${URL} ...`);
const response = await fetch(URL);
if (!response.ok) throw new Error(`HTTP ${response.status} ${response.statusText}`);

const text = await response.text();
writeFileSync(OUT_FILE, text, 'utf8');
console.log(`data/mcp.txt updated (${text.length} chars).`);
