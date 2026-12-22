import { isSql, isSqlServer } from "./detectSql";

type Clue = [pattern: { test: (text: string) => boolean }, weight: number];

/** Signs of each language. Two weak ones or one strong one are enough. */
const clues: Record<string, Clue[]> = {
  Python: [
    [/^\s*(def|class) \w+.*:\s*$/m, 2],
    [/^\s*(from [\w.]+ )?import [\w.*, ]+$/m, 1],
    [/^\s*(if|elif|for|while|with|try|except)\b.*:\s*$/m, 1],
    [/\bself\.|\bNone\b|__\w+__|\bprint\(/, 1],
  ],
  TypeScript: [
    [/^\s*(export )?(interface|type|enum) \w+/m, 2],
    [/\b(const|let|function)\b[^\n]*[\w)]\??: ?(string|number|boolean|void|unknown|Promise|Record)\b/, 2],
    [/\bas const\b|\bimport type\b|\bfunction \w*<\w+|\): [\w<>[\]| ]+ (\{|=>)/, 2],
  ],
  JavaScript: [
    [/\b(const|let|var) [\w${}[\], ]+ ?=/, 1],
    [/=>/, 1],
    [/\bfunction\b ?\w*\(|\brequire\(/, 1],
    [/\bconsole\.\w+\(|\bdocument\.\w+|\bmodule\.exports\b/, 2],
    [/^\s*(import .* from|export (default|const|function)) /m, 1],
  ],
  Rust: [
    [/\bfn \w+(<.*>)?\(.*\)( ->.*)? ?\{/, 2],
    [/\blet mut \b|\bimpl\b.*\{|\bpub (fn|struct|enum)\b|#\[\w+/, 2],
    [/\w!\(|::<|&mut /, 1],
  ],
  Go: [
    [/^package \w+$/m, 2],
    [/^func (\(\w+ \*?\w+\) )?\w+\(/m, 2],
    [/ := |\bfmt\.\w+\(/, 1],
  ],
  Java: [
    [/\bpublic (static |final )*(class|void|interface) \w+/, 1],
    [/\bSystem\.out\.|\bimport java|\bprivate (static |final )*\w+ \w+[;=(]/, 2],
  ],
  "C#": [
    [/^using [\w.]+;$/m, 2],
    [/\bnamespace [\w.]+|\bConsole\.\w+\(|\{ get; (private )?set; \}/, 2],
    [/\bpublic (static |async )*(class|void|Task)\b/, 1],
  ],
  "C++": [
    [/\bstd::|#include <(iostream|vector|string|memory|map)>|\btemplate ?</, 2],
    [/^#include /m, 1],
  ],
  C: [
    [/#include <\w+\.h>/, 2],
    [/\b(printf|malloc|sizeof)\(|\bint main\(/, 1],
  ],
  PHP: [
    [/<\?php/, 3],
    [/\$\w+->\w+|\$this\b/, 2],
  ],
  Ruby: [
    [/^\s*def \w+[?!]?(\(.*\))?\s*$/m, 1],
    [/^\s*end\s*$/m, 1],
    [/\bputs\b|\.each do \||\brequire '/, 1],
  ],
  PowerShell: [
    [/\b(Get|Set|New|Remove|Start|Stop|Write|Invoke|Import|Export|Test)-[A-Z]\w+/, 2],
    [/\$\w+ ?= |\$_\.|-(eq|ne|like|match) /, 1],
  ],
  Bash: [
    [/^#!.*\b(ba|z|k)?sh\b/, 3],
    [/^\s*(sudo|apt|apt-get|yum|dnf|brew|curl|wget|grep|echo|export|source|cd|ls|rm|cp|mv|mkdir|chmod|chown|find|sed|awk|tar|ssh|scp|rsync|systemctl|journalctl|docker|git|npm|npx|kubectl|helm) \S/m, 1],
    [/\$\{?\w+\}?|\bfi$|\bdone\b|&& |\| (grep|xargs|awk|sed|sort|head|tail|wc|tee|jq|sh|bash)\b/m, 1],
    [/^\s*(sudo|apt|apt-get|systemctl|kubectl|chmod|chown) \S|^\s*[a-z][\w-]* (.* )?-{1,2}[a-zA-Z][\w-]*( |=|$)/m, 1],
    [/\bif \[\[? .* \]\]?; then|\[\[ .* \]\]|; (then|do)$|^\s*\w+\(\) \{$|^set -[eux]/m, 2],
  ],
  SQL: [
    [{ test: isSql }, 3],
  ],
  HTML: [
    [/<!doctype html|<html|<body|<head>/i, 3],
    [/<(div|span|p|a|ul|li|button|input|script|section|h[1-6])\b[^>]*>/i, 2],
  ],
  CSS: [
    [/^\s*[.#]?[\w-]+([ >+~:.#][\w-]+)* ?\{\s*$/m, 1],
    [/^\s*[\w-]+: [^;{}]+;\s*$/m, 1],
  ],
  Dockerfile: [
    [/^FROM \S+/m, 1],
    [/^(RUN|CMD|ENTRYPOINT|COPY|WORKDIR) /m, 1],
  ],
  Markdown: [
    [/^#{1,6} \S/m, 1],
    [/^```|\[[^\]]+\]\([^)]+\)|^[-*] \S.*\n[-*] /m, 1],
  ],
  TOML: [
    [/^\[\[?[\w.-]+\]\]?$/m, 1],
    [/^[\w-]+ = ("|\d|\[|true|false)/m, 1],
  ],
  YAML: [
    [/^[\w-]+:( \S.*)?$/m, 1],
    [/^\s*- \w+|^---$|^ +[\w-]+: ?\S*/m, 1],
  ],
};

/** The language `text` is most likely written in, or "" when it isn't clear. */
export function detectLanguage(text: string): string {
  const start = text.slice(0, 20_000).trim();
  if (/^[[{]/.test(start)) {
    try {
      JSON.parse(text);
      return "JSON";
    } catch {
      // Many languages have blocks that start the same way.
    }
  }
  if (/^<\?xml/.test(start)) return "XML";

  let best = "";
  let bestScore = 1;
  for (const [language, patterns] of Object.entries(clues)) {
    const score = patterns.reduce((sum, [pattern, weight]) => sum + (pattern.test(start) ? weight : 0), 0);
    if (score > bestScore) [best, bestScore] = [language, score];
  }
  if (best === "SQL" && isSqlServer(start)) return "MS SQL";
  // TypeScript is JavaScript with more in it, so any sign of it decides between the two.
  const typed = clues.TypeScript.some(([pattern]) => pattern.test(start));
  if (best === "JavaScript" && typed) best = "TypeScript";
  // Tags inside JavaScript or TypeScript mean JSX, not a web page.
  const hasTags = /(return|=>|\() ?\(?\s*<\w+/.test(start);
  if (hasTags && /\b(const|function|import|export)\b/.test(start)) {
    return typed ? "TSX" : "JSX";
  }
  return best;
}
