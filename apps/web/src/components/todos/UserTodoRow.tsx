import type { UserTodo, UserTodoKind } from "@t3tools/contracts/userTodo";
import { useGT } from "gt-react";
import { CircleHelpIcon, EyeIcon, HandIcon } from "lucide-react";

import { textDirection } from "~/textDirection";
import { cn } from "../../lib/utils";
import { ThreadDetailsControl } from "../chat/ThreadDetailsControl";

const KIND = {
  decide: { Icon: CircleHelpIcon, color: "text-warning-foreground" },
  verify: { Icon: EyeIcon, color: "text-info-foreground" },
  do: { Icon: HandIcon, color: "text-violet-600 dark:text-violet-300/90" },
} satisfies Record<UserTodoKind, { Icon: typeof HandIcon; color: string }>;

export function useUserTodoKindLabel(kind: UserTodoKind) {
  const gt = useGT();
  return { decide: gt`Decide`, verify: gt`Verify`, do: gt`Do` }[kind];
}

/** A row of the thread details card: the kind is coloured and named, not left to the icon. */
export function UserTodoRow({
  todo,
  onOpen,
}: {
  readonly todo: UserTodo;
  readonly onOpen: (todo: UserTodo) => void;
}) {
  const { Icon, color } = KIND[todo.kind];
  const kind = useUserTodoKindLabel(todo.kind);
  const open = todo.status === "open";
  return (
    <ThreadDetailsControl onClick={() => onOpen(todo)}>
      <Icon aria-hidden className={cn("size-4 shrink-0", open ? color : "text-muted-foreground")} />
      <span
        className={cn("min-w-0 flex-1 truncate", !open && "text-muted-foreground")}
        dir={textDirection(todo.title)}
      >
        {todo.title}
      </span>
      <span className={cn("shrink-0 text-2xs", open ? color : "text-muted-foreground")}>
        {kind}
      </span>
    </ThreadDetailsControl>
  );
}
