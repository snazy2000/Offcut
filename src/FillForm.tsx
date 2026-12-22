import { useState } from "react";
import type { Placeholder } from "./placeholders";
import { Button, cn, FIELD, Input } from "./ui";

/** Asks for the value of each placeholder, then hands the values over. */
export function FillForm({
  placeholders,
  action,
  onDone,
  onCancel,
}: {
  placeholders: Placeholder[];
  action: string;
  onDone: (values: Record<string, string>) => void;
  onCancel: () => void;
}) {
  const [values, setValues] = useState(() =>
    Object.fromEntries(placeholders.map(({ name, fallback }) => [name, fallback])),
  );
  return (
    <form
      className="flex min-h-0 flex-1 flex-col gap-3 overflow-auto p-4"
      onSubmit={(event) => {
        event.preventDefault();
        onDone(values);
      }}
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.stopPropagation();
        onCancel();
      }}
    >
      {placeholders.map(({ name, choices }, index) => {
        const set = (value: string) => setValues({ ...values, [name]: value });
        return (
          <label key={name} className="flex flex-col gap-1.5">
            <span className="text-soft">{name}</span>
            {choices.length > 0 ? (
              <select
                autoFocus={index === 0}
                value={values[name]}
                onChange={(event) => set(event.target.value)}
                // A list doesn't send the form by itself, as a text field does.
                onKeyDown={(event) => {
                  if (event.key !== "Enter") return;
                  event.preventDefault();
                  event.currentTarget.form?.requestSubmit();
                }}
                // The browser adds 4 pixels of its own to the text in a list.
                className={cn(FIELD, "pl-1.5")}
              >
                {choices.map((choice) => (
                  <option key={choice}>{choice}</option>
                ))}
              </select>
            ) : (
              <Input
                autoFocus={index === 0}
                value={values[name]}
                onFocus={(event) => event.target.select()}
                onChange={(event) => set(event.target.value)}
              />
            )}
          </label>
        );
      })}
      <div className="mt-1 flex justify-end gap-2">
        <Button look="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <Button look="primary" type="submit">
          {action}
        </Button>
      </div>
    </form>
  );
}
