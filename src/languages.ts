import { LanguageDescription } from "@codemirror/language";
import { languages as builtIn } from "@codemirror/language-data";

/** What an empty language is called. */
export const PLAIN = "Plain text";

// CodeMirror only knows Bash as another name for Shell.
const shell = builtIn.find(({ name }) => name === "Shell")!;
const bash = LanguageDescription.of({ name: "Bash", extensions: ["sh"], load: () => shell.load() });
const languages = [...builtIn, bash].sort((a, b) => a.name.localeCompare(b.name));

/** Every language, with the other names it can be found by. */
export const languageChoices = languages.map(({ name, alias }) => ({
  name,
  keywords: name === "MS SQL" ? [...alias, "t-sql", "tsql", "sql server"] : [...alias],
}));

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
