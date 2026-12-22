import { X } from "lucide-react";
import { useState } from "react";
import { useStore } from "./store";

/** A tag is one word, so that #tag works when searching. */
export function splitTags(text: string) {
  return text.split(/[\s,#]+/).filter(Boolean);
}

/** The tags in use, as suggestions for a field with `list="known-tags"`. */
export function KnownTags() {
  const known = useStore((s) => s.tags);
  return (
    <datalist id="known-tags">
      {known.map((tag) => (
        <option key={tag.name} value={tag.name} />
      ))}
    </datalist>
  );
}

export function TagEditor({
  tags,
  disabled,
  onChange,
}: {
  tags: string[];
  disabled: boolean;
  onChange: (tags: string[]) => void;
}) {
  const [text, setText] = useState("");

  function add(entered: string) {
    const has = (name: string) => tags.some((tag) => tag.toLowerCase() === name.toLowerCase());
    const names = splitTags(entered).filter((name) => !has(name));
    if (names.length > 0) onChange([...tags, ...new Set(names)]);
    setText("");
  }

  return (
    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1">
      {tags.map((tag) => (
        <span key={tag} className="flex h-6 items-center gap-0.5 rounded-full border border-line pr-1 pl-2 text-xs text-soft">
          {tag}
          {!disabled && (
            <button
              type="button"
              aria-label={`Remove tag ${tag}`}
              className="rounded-full p-0.5 text-faint hover:text-text"
              onClick={() => onChange(tags.filter((other) => other !== tag))}
            >
              <X className="size-3" />
            </button>
          )}
        </span>
      ))}
      {!disabled && (
        <input
          value={text}
          list="known-tags"
          spellCheck={false}
          placeholder="Add tag"
          aria-label="Add tag"
          onChange={(event) => (/[\s,]$/.test(event.target.value) ? add(event.target.value) : setText(event.target.value))}
          onBlur={() => add(text)}
          onKeyDown={(event) => {
            if (event.key === "Enter") add(text);
            if (event.key === "Backspace" && !text) onChange(tags.slice(0, -1));
          }}
          className="h-6 w-24 bg-transparent px-1.5 text-xs outline-none placeholder:text-faint"
        />
      )}
      <KnownTags />
    </div>
  );
}
