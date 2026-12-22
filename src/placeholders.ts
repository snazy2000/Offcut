export type Placeholder = { name: string; fallback: string };

/**
 * `{{name}}` or `{{name:default}}`. Spaces just inside the braces are not allowed, so that templates
 * in Vue, Jinja and the like, which are written `{{ name }}`, are left alone.
 */
export const PLACEHOLDER = /\{\{([\p{L}\p{N}_][\p{L}\p{N}_ -]*?)(?::([^{}\n]*))?(?<! )\}\}/gu;

/** Each different name once, in the order they appear. */
export function findPlaceholders(text: string): Placeholder[] {
  const found = new Map<string, string>();
  for (const [, name, fallback] of text.matchAll(PLACEHOLDER)) {
    if (!found.get(name)) found.set(name, fallback ?? "");
  }
  return [...found].map(([name, fallback]) => ({ name, fallback }));
}

export function fillPlaceholders(text: string, values: Record<string, string>) {
  return text.replace(PLACEHOLDER, (whole, name: string) => values[name] ?? whole);
}
