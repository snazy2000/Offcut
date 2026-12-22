import { api } from "./api";

/** One to ask for. With `choices`, the value is one of those. */
export type Placeholder = { name: string; fallback: string; choices: string[] };

/**
 * `{{name}}`, `{{name:default}}` or `{{name:one|two}}`. Spaces just inside the braces are not allowed,
 * so that templates in Vue, Jinja and the like, which are written `{{ name }}`, are left alone.
 */
export const PLACEHOLDER = /\{\{([\p{L}\p{N}_][\p{L}\p{N}_ -]*?)(?::([^{}\n]*))?(?<! )\}\}/gu;

/** These are filled in without asking. */
const AUTOMATIC = ["date", "clipboard", "cursor"];

/** Each different name to ask for once, in the order they appear. */
export function findPlaceholders(text: string): Placeholder[] {
  const found = new Map<string, string>();
  for (const [, name, fallback] of text.matchAll(PLACEHOLDER)) {
    if (!AUTOMATIC.includes(name) && !found.get(name)) found.set(name, fallback ?? "");
  }
  return [...found].map(([name, fallback]) => {
    const choices = fallback.split("|").map((choice) => choice.trim());
    const isList = choices.length > 1 && choices.every(Boolean);
    return isList ? { name, fallback: choices[0], choices } : { name, fallback, choices: [] };
  });
}

/** What to paste, and how many characters from its end the cursor goes. */
export type Filled = { text: string; back: number };

/** Fills in every placeholder: the ones that were asked for from `values`, the others by themselves. */
export async function fillPlaceholders(body: string, values: Record<string, string>): Promise<Filled> {
  const names = [...body.matchAll(PLACEHOLDER)].map(([, name]) => name);
  const clipboard = names.includes("clipboard") ? await api.clipboardText() : "";
  return fillWith(body, values, clipboard, new Date());
}

/** What is filled in is never looked at again, so placeholders in it stay as they are. */
export function fillWith(body: string, values: Record<string, string>, clipboard: string, now: Date): Filled {
  let text = "";
  let cursor = -1;
  let end = 0;
  for (const match of body.matchAll(PLACEHOLDER)) {
    const [whole, name, detail] = match;
    text += body.slice(end, match.index);
    end = match.index + whole.length;
    if (name === "cursor") cursor = cursor < 0 ? text.length : cursor;
    else if (name === "clipboard") text += clipboard;
    else if (name === "date") text += formatDate(now, detail || "YYYY-MM-DD");
    else text += values[name] ?? whole;
  }
  text += body.slice(end);
  // One press of an arrow key passes a whole emoji or accented letter, however it is stored.
  const after = cursor < 0 ? "" : text.slice(cursor);
  return { text, back: [...new Intl.Segmenter().segment(after)].length };
}

/** `YYYY-MM-DD`, `D MMMM YYYY`, `dddd`, `HH:mm` and so on. Anything else in `format` stays. */
function formatDate(date: Date, format: string) {
  const name = (options: Intl.DateTimeFormatOptions) => date.toLocaleDateString(undefined, options);
  const two = (value: number) => String(value).padStart(2, "0");
  const parts: Record<string, string> = {
    YYYY: String(date.getFullYear()),
    YY: two(date.getFullYear() % 100),
    MMMM: name({ month: "long" }),
    MMM: name({ month: "short" }),
    MM: two(date.getMonth() + 1),
    dddd: name({ weekday: "long" }),
    ddd: name({ weekday: "short" }),
    DD: two(date.getDate()),
    D: String(date.getDate()),
    HH: two(date.getHours()),
    mm: two(date.getMinutes()),
    ss: two(date.getSeconds()),
  };
  return format.replace(/YYYY|YY|MMMM|MMM|MM|dddd|ddd|DD|\bD\b|HH|mm|ss/g, (part) => parts[part]);
}
