import { autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap } from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { bracketMatching, foldGutter, foldKeymap, indentOnInput } from "@codemirror/language";
import { highlightSelectionMatches, searchKeymap } from "@codemirror/search";
import { Compartment, EditorState, type Extension } from "@codemirror/state";
import {
  crosshairCursor,
  Decoration,
  drawSelection,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
  MatchDecorator,
  rectangularSelection,
  ViewPlugin,
  type DecorationSet,
  type ViewUpdate,
} from "@codemirror/view";
import { useEffect, useRef } from "react";
import { findLanguage } from "../languages";
import { PLACEHOLDER } from "../placeholders";
import { codeTheme } from "./codeTheme";

const placeholderMarks = new MatchDecorator({
  // A copy, because searching moves the position that a global expression remembers.
  regexp: new RegExp(PLACEHOLDER),
  decoration: Decoration.mark({ class: "cm-placeholder-name" }),
});

const markPlaceholders = ViewPlugin.fromClass(
  class {
    marks: DecorationSet;
    constructor(view: EditorView) {
      this.marks = placeholderMarks.createDeco(view);
    }
    update(update: ViewUpdate) {
      this.marks = placeholderMarks.updateDeco(update, this.marks);
    }
  },
  { decorations: (plugin) => plugin.marks },
);

/** Highlighting for `language`, loaded when it is first needed. */
export async function loadLanguage(language: string): Promise<Extension> {
  const support = await findLanguage(language)?.load();
  const isProse = !language || language === "Markdown";
  return [support ?? [], isProse ? EditorView.lineWrapping : []];
}

export function CodeEditor({
  initial,
  language,
  readOnly,
  onChange,
  onPaste,
}: {
  initial: string;
  language: string;
  readOnly: boolean;
  onChange: (text: string) => void;
  /** Called with the whole text after something was pasted. */
  onPaste: (text: string) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView>(null);
  const languageSlot = useRef(new Compartment());
  const handlers = useRef({ onChange, onPaste });
  useEffect(() => {
    handlers.current = { onChange, onPaste };
  });

  // The editor keeps its own text after this, so later values of `initial` don't matter.
  useEffect(() => {
    const editor = new EditorView({
      parent: host.current!,
      doc: initial,
      extensions: [
        lineNumbers(),
        foldGutter(),
        highlightActiveLine(),
        highlightActiveLineGutter(),
        highlightSelectionMatches(),
        history(),
        drawSelection(),
        rectangularSelection(),
        crosshairCursor(),
        indentOnInput(),
        bracketMatching(),
        closeBrackets(),
        autocompletion({ activateOnTyping: true }),
        markPlaceholders,
        EditorState.allowMultipleSelections.of(true),
        EditorState.readOnly.of(readOnly),
        EditorView.contentAttributes.of({ "aria-label": "Snippet text" }),
        keymap.of([
          ...closeBracketsKeymap,
          ...defaultKeymap,
          ...searchKeymap,
          ...historyKeymap,
          ...foldKeymap,
          ...completionKeymap,
          indentWithTab,
        ]),
        codeTheme,
        languageSlot.current.of([]),
        EditorView.updateListener.of((update) => {
          if (!update.docChanged) return;
          const text = update.state.doc.toString();
          handlers.current.onChange(text);
          if (update.transactions.some((change) => change.isUserEvent("input.paste"))) handlers.current.onPaste(text);
        }),
      ],
    });
    view.current = editor;
    return () => editor.destroy();
  }, []);

  useEffect(() => {
    let latest = true;
    void loadLanguage(language).then((extension) => {
      if (latest) view.current?.dispatch({ effects: languageSlot.current.reconfigure(extension) });
    });
    return () => {
      latest = false;
    };
  }, [language]);

  return <div ref={host} className="min-h-0 flex-1 overflow-hidden" />;
}
