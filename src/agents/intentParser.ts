/**
 * Intent parser agent.
 * ---------------------
 * This module provides a lightweight, deterministic intent parser that can run
 * locally without an LLM.  It will be used as the first LangGraph node to
 * categorize user prompts before any expensive model calls are performed.
 */

export type IntentCategory =
  | 'generate_xml'
  | 'modify_xml'
  | 'validate_xml'
  | 'clarify_context'
  | 'unknown';

export type IntentScope = 'in_scope' | 'needs_clarification' | 'out_of_scope';

export interface IntentParserInput {
  prompt: string;
  sessionId?: string;
  userId?: string;
  // Hooks for future telemetry; ignored by the parser for now.
  metadata?: Record<string, unknown>;
}

export interface IntentSignal {
  label: IntentCategory;
  score: number;
  evidence: string[];
}

export interface IntentParserResult {
  primaryIntent: IntentSignal;
  secondaryIntents: IntentSignal[];
  keywords: string[];
  constraints: string[];
  scope: IntentScope;
  warnings: string[];
  sanitizedPrompt: string;
}

export interface IntentParserConfig {
  /**
   * Intents considered within the supported XML generation scope.
   */
  allowedIntents?: IntentCategory[];
  /**
   * Floor for a signal to be returned as the primary intent.
   */
  minConfidence?: number;
}

const DEFAULT_ALLOWED_INTENTS: IntentCategory[] = [
  'generate_xml',
  'modify_xml',
  'validate_xml',
  'clarify_context',
];

const DEFAULT_MIN_CONFIDENCE = 0.25;

const STOP_WORDS = new Set([
  'a',
  'about',
  'an',
  'and',
  'are',
  'as',
  'at',
  'be',
  'by',
  'for',
  'from',
  'how',
  'i',
  'in',
  'is',
  'it',
  'of',
  'on',
  'or',
  'please',
  'should',
  'that',
  'the',
  'this',
  'to',
  'want',
  'we',
  'with',
  'you',
]);

interface CategoryHeuristic {
  category: IntentCategory;
  keywords: string[];
  patterns?: RegExp[];
  baseScore: number;
}

const CATEGORY_HEURISTICS: CategoryHeuristic[] = [
  {
    category: 'generate_xml',
    keywords: ['generate', 'create', 'produce', 'draft', 'build', 'xml'],
    patterns: [
      /build (an?|the) xml/i,
      /generate .*test (case|suite)/i,
      /(write|draft).*xml/i,
    ],
    baseScore: 0.4,
  },
  {
    category: 'modify_xml',
    keywords: ['update', 'adjust', 'change', 'refine', 'tweak', 'extend'],
    patterns: [/update .*xml/i, /(adjust|refine) the test/i],
    baseScore: 0.25,
  },
  {
    category: 'validate_xml',
    keywords: ['validate', 'verify', 'check', 'ensure', 'lint'],
    patterns: [
      /(validate|verify).*xml/i,
      /ensure .*constraints?/i,
      /internal validation/i,
    ],
    baseScore: 0.25,
  },
  {
    category: 'clarify_context',
    keywords: ['explain', 'context', 'rule', 'stepfile', 'clarify'],
    patterns: [/which rules/i, /what context/i],
    baseScore: 0.15,
  },
];

const CONSTRAINT_PATTERNS: RegExp[] = [
  /(must|should|need to|ensure) ([^.]+)\.?/gi,
  /(no|avoid) ([^.]+)\.?/gi,
];

export class IntentParserError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'IntentParserError';
  }
}

export class IntentParserAgent {
  private readonly allowedIntents: Set<IntentCategory>;
  private readonly minConfidence: number;

  constructor(config: IntentParserConfig = {}) {
    this.allowedIntents = new Set(
      config.allowedIntents ?? DEFAULT_ALLOWED_INTENTS,
    );
    this.minConfidence = config.minConfidence ?? DEFAULT_MIN_CONFIDENCE;
  }

  parse(input: IntentParserInput): IntentParserResult {
    const sanitizedPrompt = sanitizePrompt(input.prompt);

    if (!sanitizedPrompt) {
      throw new IntentParserError('Prompt is required for intent parsing.');
    }

    const tokens = tokenize(sanitizedPrompt);
    const keywords = extractKeywords(tokens);
    const intentSignals = scoreIntents(sanitizedPrompt, keywords);

    const [primaryIntent, ...secondaryIntents] = normalizeIntentScores(
      intentSignals,
      this.minConfidence,
    );

    const fallbackIntent: IntentSignal = {
      label: 'unknown',
      score: 1,
      evidence: [],
    };
    const resolvedPrimary = primaryIntent ?? fallbackIntent;
    const scope = this.resolveScope(resolvedPrimary);
    const constraints = extractConstraints(sanitizedPrompt);
    const warnings = collectWarnings(scope, resolvedPrimary, sanitizedPrompt);

    return {
      primaryIntent: resolvedPrimary,
      secondaryIntents: primaryIntent ? secondaryIntents : [],
      keywords,
      constraints,
      scope,
      warnings,
      sanitizedPrompt,
    };
  }

  private resolveScope(intent: IntentSignal): IntentScope {
    if (this.allowedIntents.has(intent.label) && intent.score > 0) {
      if (intent.label === 'clarify_context' && intent.score < 0.5) {
        return 'needs_clarification';
      }
      return 'in_scope';
    }
    return intent.label === 'unknown' ? 'needs_clarification' : 'out_of_scope';
  }
}

function sanitizePrompt(prompt: string | undefined | null): string {
  if (!prompt) {
    return '';
  }
  return prompt.replace(/\s+/g, ' ').trim();
}

function tokenize(prompt: string): string[] {
  return prompt
    .toLowerCase()
    .split(/[^a-z0-9]+/i)
    .filter(Boolean);
}

function extractKeywords(tokens: string[]): string[] {
  const freq = new Map<string, number>();
  for (const token of tokens) {
    if (STOP_WORDS.has(token)) {
      continue;
    }
    const count = freq.get(token) ?? 0;
    freq.set(token, count + 1);
  }

  return [...freq.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10)
    .map(([token]) => token);
}

function scoreIntents(prompt: string, keywords: string[]): IntentSignal[] {
  const signals: IntentSignal[] = [];
  for (const heuristic of CATEGORY_HEURISTICS) {
    let score = heuristic.baseScore;
    const evidence: string[] = [];

    for (const keyword of heuristic.keywords) {
      if (keywords.includes(keyword)) {
        score += 0.1;
        evidence.push(`keyword:${keyword}`);
      }
    }

    if (heuristic.patterns) {
      for (const pattern of heuristic.patterns) {
        if (pattern.test(prompt)) {
          score += 0.2;
          evidence.push(`pattern:${pattern.source}`);
        }
      }
    }

    signals.push({
      label: heuristic.category,
      score,
      evidence,
    });
  }

  // Unknown intent acts as the fallback baseline.
  const xmlMentioned = /xml|test case|testcase/i.test(prompt);
  signals.push({
    label: 'unknown',
    score: xmlMentioned ? 0.15 : 0.05,
    evidence: xmlMentioned ? ['pattern:xml'] : [],
  });

  return signals;
}

function normalizeIntentScores(
  signals: IntentSignal[],
  minConfidence: number,
): IntentSignal[] {
  const total = signals.reduce((sum, signal) => sum + signal.score, 0);
  const normalized = signals
    .map((signal) => ({
      ...signal,
      score: total > 0 ? signal.score / total : 0,
    }))
    .sort((a, b) => b.score - a.score);

  const [primary, ...rest] = normalized;
  if (!primary || primary.score < minConfidence) {
    return [
      {
        label: 'unknown',
        score: 1,
        evidence: [],
      },
    ];
  }

  return [primary, ...rest];
}

function extractConstraints(prompt: string): string[] {
  const constraints: string[] = [];
  for (const pattern of CONSTRAINT_PATTERNS) {
    let match: RegExpExecArray | null;
    // eslint-disable-next-line no-cond-assign
    while ((match = pattern.exec(prompt)) !== null) {
      const [, lead, clause] = match;
      if (!lead || !clause) {
        continue;
      }
      constraints.push(`${lead.trim()} ${clause.trim()}`.trim());
    }
  }
  return constraints;
}

function collectWarnings(
  scope: IntentScope,
  intent: IntentSignal,
  prompt: string,
): string[] {
  const warnings: string[] = [];
  if (scope === 'out_of_scope') {
    warnings.push(
      `Intent "${intent.label}" is not supported by the XML generator.`,
    );
  } else if (scope === 'needs_clarification') {
    warnings.push('Intent is ambiguous; consider gathering clarifying details.');
  }

  if (!/xml/i.test(prompt)) {
    warnings.push('Prompt does not mention XML explicitly; confirm expectations.');
  }

  return warnings;
}

export const intentParserAgent = new IntentParserAgent();
