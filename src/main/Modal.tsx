import { X } from "lucide-react";
import { AlertDialog, Dialog } from "radix-ui";
import { useEffect, useState, type ReactNode } from "react";
import { api, type Snippet } from "../api";
import { FillForm } from "../FillForm";
import { findPlaceholders } from "../placeholders";
import { Button, cn, IconButton } from "../ui";
import { copyText } from "./copySnippet";
import { attempt, hideToast, openDialog, showError, useStore } from "./store";

const PANEL =
  "fixed left-1/2 z-50 -translate-x-1/2 overflow-hidden rounded-xl border border-line bg-bg shadow-2xl outline-none";

export function Modal({
  title,
  className,
  onClose = () => openDialog(null),
  children,
}: {
  title: string;
  className?: string;
  onClose?: () => void;
  children: ReactNode;
}) {
  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="overlay" />
        <Dialog.Content
          aria-describedby={undefined}
          // Focuses the panel itself, unless something in it asked for the focus.
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            (event.currentTarget as HTMLElement).focus();
          }}
          className={cn(PANEL, "top-1/2 flex max-h-[88vh] w-[520px] max-w-[92vw] -translate-y-1/2 flex-col", className)}
        >
          <header className="flex h-12 shrink-0 items-center border-b border-line pr-2.5 pl-5">
            <Dialog.Title className="flex-1 text-sm font-semibold">{title}</Dialog.Title>
            <Dialog.Close asChild>
              <IconButton label="Close">
                <X className="size-4" />
              </IconButton>
            </Dialog.Close>
          </header>
          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** Shows the question from `ask`, if there is one. */
export function QuestionDialog() {
  const question = useStore((s) => s.question);
  if (!question) return null;
  return (
    <AlertDialog.Root open onOpenChange={(open) => !open && question.answer(false)}>
      <AlertDialog.Portal>
        <AlertDialog.Overlay className="overlay" style={{ zIndex: 60 }} />
        <AlertDialog.Content className={cn(PANEL, "top-1/3 w-[400px] p-5")} style={{ zIndex: 61 }}>
          <AlertDialog.Title className="text-sm font-semibold">{question.title}</AlertDialog.Title>
          <AlertDialog.Description className="mt-2 text-soft">{question.text}</AlertDialog.Description>
          <div className="mt-5 flex justify-end gap-2">
            <AlertDialog.Cancel asChild>
              <Button>Cancel</Button>
            </AlertDialog.Cancel>
            <AlertDialog.Action asChild>
              <Button look={question.danger ? "danger" : "primary"} onClick={() => question.answer(true)}>
                {question.action}
              </Button>
            </AlertDialog.Action>
          </div>
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}

export function Toast() {
  const toast = useStore((s) => s.toast);
  return (
    <div role="status" className="pointer-events-none fixed inset-x-0 bottom-6 z-[70] flex justify-center">
      {toast && (
        <div className="pointer-events-auto flex min-h-9 max-w-[70vw] items-center gap-3 rounded-lg border border-line bg-raised py-1.5 pr-1.5 pl-3.5 shadow-xl">
          <span className="select-text">{toast.text}</span>
          {toast.undo && (
            <Button
              look="ghost"
              onClick={() => {
                hideToast();
                toast.undo?.();
              }}
            >
              Undo
            </Button>
          )}
          <IconButton label="Dismiss" onClick={hideToast}>
            <X className="size-3.5" />
          </IconButton>
        </div>
      )}
    </div>
  );
}

/** Asks for the placeholders of the selected snippet, then copies it. */
export function FillDialog() {
  const selected = useStore((s) => s.selected);
  const [snippet, setSnippet] = useState<Snippet | null>(null);
  useEffect(() => {
    if (selected !== null) api.snippet(selected).then(setSnippet, showError);
  }, [selected]);
  if (!snippet) return null;
  return (
    <Modal title={snippet.title || "Untitled"} className="w-[420px]">
      <FillForm
        body={snippet.body}
        placeholders={findPlaceholders(snippet.body)}
        action="Copy"
        onCancel={() => openDialog(null)}
        onDone={(text) => {
          openDialog(null);
          attempt(() => copyText(snippet.id, text));
        }}
      />
    </Modal>
  );
}
