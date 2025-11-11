import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

const RULES_DIR = path.resolve(process.cwd(), 'rules');
const STEPS_DIR = path.resolve(process.cwd(), 'stepfiles');
const MAX_SNIPPET_LENGTH = 1500;

export interface ContextFileRecord {
  path: string;
  content: string;
  snippet: string;
  size: number;
  checksum: string;
  keywords: string[];
}

export interface GlobalContextCache {
  rules: ContextFileRecord[];
  stepfiles: ContextFileRecord[];
  combinedText: string;
  loadedAt: number;
}

let cachePromise: Promise<GlobalContextCache> | null = null;

export function warmGlobalContext(forceReload = false) {
  if (!cachePromise || forceReload) {
    cachePromise = loadGlobalContext();
  }
  return cachePromise;
}

export async function getGlobalContext(forceReload = false) {
  return warmGlobalContext(forceReload);
}

async function loadGlobalContext(): Promise<GlobalContextCache> {
  const [rules, stepfiles] = await Promise.all([
    readDirectory(RULES_DIR),
    readDirectory(STEPS_DIR),
  ]);

  const combinedText = [...rules, ...stepfiles]
    .map((file) => `### ${file.path}\n${file.snippet}`)
    .join('\n\n');

  return {
    rules,
    stepfiles,
    combinedText,
    loadedAt: Date.now(),
  };
}

async function readDirectory(dirPath: string): Promise<ContextFileRecord[]> {
  try {
    const entries = await fs.readdir(dirPath);
    const files = await Promise.all(
      entries.map(async (entry) => {
        const fullPath = path.join(dirPath, entry);
        const stat = await fs.stat(fullPath);
        if (stat.isDirectory()) {
          return readDirectory(fullPath);
        }
        if (!stat.isFile()) {
          return [];
        }
        const content = await fs.readFile(fullPath, 'utf8');
        return [
          {
            path: path.relative(process.cwd(), fullPath),
            content,
            snippet: content.slice(0, MAX_SNIPPET_LENGTH),
            size: stat.size,
            checksum: checksum(content),
            keywords: extractKeywords(content),
          },
        ];
      }),
    );
    return files.flat();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return [];
    }
    throw error;
  }
}

function checksum(content: string) {
  return createHash('sha1').update(content).digest('hex');
}

function extractKeywords(content: string): string[] {
  const entries = content
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .reduce<Map<string, number>>((acc, token) => {
      const count = acc.get(token) ?? 0;
      acc.set(token, count + 1);
      return acc;
    }, new Map());

  return Array.from(entries.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 12)
    .map(([token]) => token);
}
