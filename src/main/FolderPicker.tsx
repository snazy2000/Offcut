import { FolderClosed } from "lucide-react";
import { DropdownMenu } from "radix-ui";
import { attempt, folderPath, moveTo, useStore } from "./store";

/** A button that moves the snippets in `ids` to the folder you choose. */
export function FolderPicker({ ids, label }: { ids: number[]; label: string }) {
  const folders = useStore((s) => s.folders);
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger
        aria-label={`Folder: ${label}`}
        className="flex h-7 max-w-52 items-center gap-1.5 rounded-md px-2 text-soft outline-none hover:bg-hover hover:text-text focus-visible:ring-2 focus-visible:ring-accent"
      >
        <FolderClosed className="size-3.5 shrink-0 text-faint" />
        <span className="truncate">{label}</span>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="start" sideOffset={4} className="menu">
          <DropdownMenu.Item className="menu-item" onSelect={() => attempt(() => moveTo(ids, null))}>
            No folder
          </DropdownMenu.Item>
          {folders.map((folder) => (
            <DropdownMenu.Item
              key={folder.id}
              className="menu-item"
              onSelect={() => attempt(() => moveTo(ids, folder.id))}
            >
              {folderPath(folders, folder.id)}
            </DropdownMenu.Item>
          ))}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
