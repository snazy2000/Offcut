import { Eye, Lock } from "lucide-react";
import { Button } from "../ui";

/** Stands in for the text of a secret snippet until it is asked for. */
export function Hidden({ text, onShow }: { text: string; onShow: () => void }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 text-soft">
      <Lock className="size-5 text-faint" />
      <p>{text}</p>
      <Button onClick={onShow}>
        <Eye className="size-3.5" /> Show
      </Button>
    </div>
  );
}
