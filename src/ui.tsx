import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode, Ref } from "react";
import { languageColor } from "./languageColors";

export function cn(...classes: (string | false | null | undefined)[]) {
  return classes.filter(Boolean).join(" ");
}

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  look?: "plain" | "primary" | "danger" | "ghost";
  ref?: Ref<HTMLButtonElement>;
};

export function Button({ look = "plain", className, ...props }: ButtonProps) {
  return (
    <button
      type="button"
      className={cn(
        "inline-flex h-7 shrink-0 items-center justify-center gap-1.5 rounded-md px-2.5 font-medium outline-none",
        "focus-visible:ring-2 focus-visible:ring-accent disabled:pointer-events-none disabled:opacity-45",
        look === "plain" && "border border-line bg-raised hover:bg-hover",
        look === "primary" && "bg-accent text-white hover:brightness-110",
        look === "danger" && "bg-danger text-white hover:brightness-110",
        look === "ghost" && "text-soft hover:bg-hover hover:text-text",
        className,
      )}
      {...props}
    />
  );
}

/** A square button with only an icon. `label` is its tooltip and its name for screen readers. */
export function IconButton({
  label,
  active,
  className,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { label: string; active?: boolean; ref?: Ref<HTMLButtonElement> }) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={active}
      className={cn(
        "inline-flex size-7 shrink-0 items-center justify-center rounded-md outline-none hover:bg-hover",
        "focus-visible:ring-2 focus-visible:ring-accent disabled:pointer-events-none disabled:opacity-45",
        active ? "text-text" : "text-faint hover:text-text",
        className,
      )}
      {...props}
    />
  );
}

/** How a field to type or choose in looks. */
export const FIELD =
  "h-8 w-full rounded-md border border-line bg-raised px-2.5 outline-none placeholder:text-faint focus:border-accent";

export function Input({ className, ...props }: InputHTMLAttributes<HTMLInputElement> & { ref?: Ref<HTMLInputElement> }) {
  return (
    <input
      spellCheck={false}
      autoComplete="off"
      className={cn(FIELD, className)}
      {...props}
    />
  );
}

export function Keys({ children }: { children: ReactNode }) {
  return (
    <kbd className="rounded border border-line bg-raised px-1 py-px font-sans text-[11px] leading-4 text-soft">
      {children}
    </kbd>
  );
}

export function LanguageDot({ language }: { language: string }) {
  return <span className="size-2 shrink-0 rounded-full" style={{ background: languageColor(language) }} />;
}
