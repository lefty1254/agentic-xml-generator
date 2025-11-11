export interface ValidationResult {
  isValid: boolean;
  issues: string[];
  warnings: string[];
}

export function validateXml(xml: string): ValidationResult {
  const issues: string[] = [];
  const warnings: string[] = [];

  const trimmed = xml.trim();
  if (!trimmed) {
    issues.push('XML payload is empty.');
    return { isValid: false, issues, warnings };
  }

  const rootMatch = trimmed.match(/^<([a-zA-Z0-9:_-]+)(\s[^>]*)?>/);
  if (!rootMatch) {
    issues.push('Unable to detect root XML element.');
  }

  if (/<script/i.test(trimmed)) {
    issues.push('XML contains forbidden <script> tag.');
  }

  if (!areTagsBalanced(trimmed)) {
    issues.push('XML tags appear to be unbalanced.');
  }

  if (!trimmed.startsWith('<?xml')) {
    warnings.push('XML declaration missing; consider adding `<?xml ... ?>`.');
  }

  return {
    isValid: issues.length === 0,
    issues,
    warnings,
  };
}

function areTagsBalanced(xml: string): boolean {
  const stack: string[] = [];
  const tagRegex = /<\/?([a-zA-Z0-9:_-]+)([^>]*)>/g;
  let match: RegExpExecArray | null;

  while ((match = tagRegex.exec(xml)) !== null) {
    const [fullMatch, tagName] = match;
    if (!tagName) {
      continue;
    }
    const isClosing = fullMatch.startsWith('</');
    const isSelfClosing = fullMatch.endsWith('/>');
    if (isSelfClosing) {
      continue;
    }
    if (isClosing) {
      const last = stack.pop();
      if (last !== tagName) {
        return false;
      }
    } else {
      stack.push(tagName);
    }
  }

  return stack.length === 0;
}
