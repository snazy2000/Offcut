import { Command } from "cmdk";
import { ChevronDown } from "lucide-react";
import { Popover } from "radix-ui";
import { useState } from "react";
import { languageChoices, PLAIN } from "../languages";
import { LanguageDot } from "../ui";

export function LanguagePicker({
  language,
  disabled,
  onChange,
}: {
  language: string;
  disabled: boolean;
  onChange: (language: string) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger
        disabled={disabled}
        aria-label={`Language: ${language || PLAIN}`}
        className="flex h-7 items-center gap-2 rounded-md px-2 text-soft outline-none hover:bg-hover hover:text-text focus-visible:ring-2 focus-visible:ring-accent"
      >
        <LanguageDot language={language} />
        {language || PLAIN}
        <ChevronDown className="size-3 text-faint" />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="start" sideOffset={4} className="menu !overflow-hidden !p-0">
          <Command label="Choose a language">
            <Command.Input
              autoFocus
              placeholder="Search languages"
              className="h-9 w-full border-b border-line bg-transparent px-3 outline-none placeholder:text-faint"
            />
            <Command.List className="max-h-72 overflow-auto p-1">
              <Command.Empty className="p-3 text-center text-faint">No such language.</Command.Empty>
              {[{ name: PLAIN, keywords: ["none"] }, ...languageChoices].map(({ name, keywords }) => (
                <Command.Item
                  key={name}
                  value={name}
                  keywords={keywords}
                  className="menu-item"
                  onSelect={() => {
                    onChange(name === PLAIN ? "" : name);
                    setOpen(false);
                  }}
                >
                  <LanguageDot language={name} />
                  {name}
                </Command.Item>
              ))}
            </Command.List>
          </Command>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
