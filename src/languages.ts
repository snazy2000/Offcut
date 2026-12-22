import type { LanguageDescription } from "@codemirror/language";
import { languages } from "@codemirror/language-data";

/** What an empty language is called. */
export const PLAIN = "Plain text";

export const languageNames = languages.map(({ name }) => name).sort((a, b) => a.localeCompare(b));

export function findLanguage(name: string): LanguageDescription | undefined {
  return languages.find((language) => language.name === name);
}

/** Where the first extension CodeMirror lists isn't the usual one, or it lists none. */
const usual: Record<string, string> = {
  "Common Lisp": "lisp",
  Dockerfile: "dockerfile",
  Fortran: "f90",
  LaTeX: "tex",
  "MS SQL": "sql",
  "MariaDB SQL": "sql",
  MySQL: "sql",
  Nginx: "conf",
  Pascal: "pas",
  PostgreSQL: "sql",
  "Properties files": "properties",
  Python: "py",
  SQLite: "sql",
};

export const fileExtensions: Record<string, string> = Object.fromEntries(
  languages.map(({ name, extensions }) => [name, usual[name] ?? extensions[0] ?? "txt"]),
);
