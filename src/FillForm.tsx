import { useState } from "react";
import { fillPlaceholders, type Placeholder } from "./placeholders";
import { Button, Input } from "./ui";

/** Asks for the value of each placeholder, then hands over the finished text. */
export function FillForm({
  body,
  placeholders,
  action,
  onDone,
  onCancel,
}: {
  body: string;
  placeholders: Placeholder[];
  action: string;
  onDone: (text: string) => void;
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
        onDone(fillPlaceholders(body, values));
      }}
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.stopPropagation();
        onCancel();
      }}
    >
      {placeholders.map(({ name }, index) => (
        <label key={name} className="flex flex-col gap-1.5">
          <span className="text-soft">{name}</span>
          <Input
            autoFocus={index === 0}
            value={values[name]}
            onFocus={(event) => event.target.select()}
            onChange={(event) => setValues({ ...values, [name]: event.target.value })}
          />
        </label>
      ))}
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
