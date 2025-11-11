import type { GlobalContextCache } from '../context/contextLoader.js';

export type ContextSourceType = 'rule' | 'stepfile';

export interface RetrievedContextSnippet {
  type: ContextSourceType;
  path: string;
  snippet: string;
  score: number;
}

export interface ContextRetrievalResult {
  snippets: RetrievedContextSnippet[];
  combinedContext: string;
  keywords: string[];
  totalSources: number;
}

export interface ContextRetrieverOptions {
  maxSnippets?: number;
}

export async function retrieveContext(
  cache: GlobalContextCache,
  keywords: string[],
  options: ContextRetrieverOptions = {},
): Promise<ContextRetrievalResult> {
  const maxSnippets = options.maxSnippets ?? 6;
  const normalizedKeywords = keywords.map((keyword) => keyword.toLowerCase());

  const ruleMatches = scoreRecords('rule', cache.rules, normalizedKeywords);
  const stepfileMatches = scoreRecords(
    'stepfile',
    cache.stepfiles,
    normalizedKeywords,
  );

  if (normalizedKeywords.length === 0) {
    const fallbackSnippets = [
      ...takeDefaultSnippets('rule', cache.rules, Math.ceil(maxSnippets / 2)),
      ...takeDefaultSnippets(
        'stepfile',
        cache.stepfiles,
        Math.floor(maxSnippets / 2),
      ),
    ];
    return {
      snippets: fallbackSnippets,
      combinedContext: fallbackSnippets
        .map(
          (snippet, index) =>
            `[${index + 1}] (${snippet.type}) ${snippet.path}\n${snippet.snippet}`,
        )
        .join('\n\n'),
      keywords: [],
      totalSources: cache.rules.length + cache.stepfiles.length,
    };
  }

  const snippets = [...ruleMatches, ...stepfileMatches]
    .sort((a, b) => b.score - a.score)
    .slice(0, maxSnippets);

  const combinedContext = snippets
    .map(
      (snippet, index) =>
        `[${index + 1}] (${snippet.type}) ${snippet.path}\n${snippet.snippet}`,
    )
    .join('\n\n');

  return {
    snippets,
    combinedContext,
    keywords: normalizedKeywords,
    totalSources: cache.rules.length + cache.stepfiles.length,
  };
}

function scoreRecords(
  type: ContextSourceType,
  records: GlobalContextCache['rules'] | GlobalContextCache['stepfiles'],
  keywords: string[],
): RetrievedContextSnippet[] {
  return records
    .map((record) => {
      const score = keywords.reduce((sum, keyword) => {
        if (record.keywords.includes(keyword)) {
          return sum + 2;
        }
        if (record.content.toLowerCase().includes(keyword)) {
          return sum + 1;
        }
        return sum;
      }, 0);
      return {
        type,
        path: record.path,
        snippet: record.snippet,
        score,
      };
    })
    .filter((record) => record.score > 0)
    .sort((a, b) => b.score - a.score);
}

function takeDefaultSnippets(
  type: ContextSourceType,
  records: GlobalContextCache['rules'] | GlobalContextCache['stepfiles'],
  count: number,
): RetrievedContextSnippet[] {
  return records
    .slice(0, count)
    .map((record) => ({
      type,
      path: record.path,
      snippet: record.snippet,
      score: 1,
    }));
}
