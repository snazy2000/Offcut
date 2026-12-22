import { Star, Trash2 } from "lucide-react";
import { useState } from "react";
import { Button, Input } from "../ui";
import { FolderPicker } from "./FolderPicker";
import { addTags, attempt, deleteForever, restore, setFavourite, trash, useStore } from "./store";
import { KnownTags, splitTags } from "./TagEditor";

/** Takes the place of the editor while several snippets are selected. */
export function Several({ ids }: { ids: number[] }) {
  const inTrash = useStore((s) => s.view.kind === "trash");
  const allFavourite = useStore((s) => s.rows.every((row) => row.favourite || !ids.includes(row.id)));
  const [tags, setTags] = useState("");
  return (
    <section
      aria-label="Selected snippets"
      className="flex min-w-0 flex-1 flex-col items-center justify-center gap-5 p-6"
    >
      <h2 className="text-lg font-semibold">{ids.length} snippets selected</h2>
      {inTrash ? (
        <div className="flex gap-2">
          <Button onClick={() => attempt(() => restore(ids))}>Restore</Button>
          <Button look="ghost" onClick={() => attempt(() => deleteForever(ids))}>
            Delete forever
          </Button>
        </div>
      ) : (
        <>
          <form
            className="flex w-64 gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              const names = splitTags(tags);
              setTags("");
              if (names.length > 0) attempt(() => addTags(ids, names));
            }}
          >
            <Input
              value={tags}
              list="known-tags"
              placeholder="Add a tag to all of them"
              aria-label="Add a tag to all of them"
              onChange={(event) => setTags(event.target.value)}
            />
            <KnownTags />
          </form>
          <div className="flex flex-wrap items-center justify-center gap-2 font-medium">
            <FolderPicker ids={ids} label="Move to folder" />
            <Button look="ghost" onClick={() => attempt(() => setFavourite(ids, !allFavourite))}>
              <Star className="size-3.5" /> {allFavourite ? "Remove from favourites" : "Add to favourites"}
            </Button>
            <Button look="ghost" onClick={() => attempt(() => trash(ids))}>
              <Trash2 className="size-3.5" /> Move to trash
            </Button>
          </div>
        </>
      )}
    </section>
  );
}
