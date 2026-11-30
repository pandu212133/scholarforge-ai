export function parseResilientJson<T = unknown>(raw: string): T {
  if (typeof raw !== 'string' || !raw.trim()) {
    throw new Error('Empty AI response.');
  }
  const cleaned = raw
    .trim()
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '')
    .trim();

  try {
    return JSON.parse(cleaned) as T;
  } catch {
    // Attempt structural normalization
  }

  const normalized = cleaned.replace(/,\s*([}\]])/g, '$1').replace(/}\s*(?={)/g, '},');
  const firstBrace = normalized.indexOf('{');
  const firstBracket = normalized.indexOf('[');
  const start =
    firstBracket !== -1 && (firstBrace === -1 || firstBracket < firstBrace)
      ? firstBracket
      : firstBrace;

  if (start !== -1) {
    const endChar = normalized[start] === '[' ? ']' : '}';
    const end = normalized.lastIndexOf(endChar);
    if (end > start) {
      try {
        return JSON.parse(normalized.slice(start, end + 1)) as T;
      } catch {
        // Fall through to truncation recovery
      }
    }
  }

  // Truncation recovery closing at last complete array item
  if (start !== -1) {
    let inStr = false;
    let esc = false;
    const stack: string[] = [];
    let lastArrayItemEnd = -1;
    let closingTail = '';
    for (let i = start; i < normalized.length; i++) {
      const ch = normalized[i];
      if (esc) {
        esc = false;
        continue;
      }
      if (inStr) {
        if (ch === '\\') esc = true;
        else if (ch === '"') inStr = false;
        continue;
      }
      if (ch === '"') inStr = true;
      else if (ch === '{' || ch === '[') stack.push(ch);
      else if (ch === '}' || ch === ']') {
        const expected = ch === '}' ? '{' : '[';
        if (stack[stack.length - 1] === expected) {
          stack.pop();
          if (ch === '}' && stack.length > 0 && stack[stack.length - 1] === '[') {
            lastArrayItemEnd = i;
            closingTail = stack
              .slice()
              .reverse()
              .map((s) => (s === '[' ? ']' : '}'))
              .join('');
          }
          if (stack.length === 0) {
            return JSON.parse(normalized.slice(start, i + 1)) as T;
          }
        }
      }
    }
    if (lastArrayItemEnd !== -1) {
      return JSON.parse(`${normalized.slice(start, lastArrayItemEnd + 1)}${closingTail}`) as T;
    }
  }

  throw new Error('AI returned malformed or truncated JSON.');
}
