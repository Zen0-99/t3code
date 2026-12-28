import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { UserTodoId } from "@t3tools/contracts/userTodo";
import { useGT, useMessages } from "gt-react";
import { ChevronDownIcon } from "lucide-react";
import { useState } from "react";

import { textDirection } from "~/textDirection";
import { cn } from "../../lib/utils";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { UserTodoDialog } from "../todos/UserTodoDialog";
import { UserTodoRow } from "../todos/UserTodoRow";
import { Button } from "../ui/button";
import { ThreadDetailsControl } from "./ThreadDetailsControl";
import { ThreadDetailsSection } from "./ThreadDetailsSection";

/** Rows shown before the rest fold away, so one section cannot take over the card. */
const FOLDED_ROWS = 3;

/** What this thread waits on from the user. Renders nothing when there is nothing. */
export function ThreadDetailsUserTodos({
  environmentId,
  threadId,
  compact,
}: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly compact: boolean;
}) {
  const gt = useGT();
  const query = useEnvironmentQuery(
    serverEnvironment.userTodosLive({ environmentId, input: {} }),
    useMessages(),
  );
  const [openId, setOpenId] = useState<UserTodoId | null>(null);
  const [expanded, setExpanded] = useState(false);
  const todos = (query.data?.todos ?? []).filter((todo) => todo.threadId === threadId);
  // The server lists oldest first, so the one that has waited longest leads.
  const open = todos.filter((todo) => todo.status === "open");
  const selected = todos.find((todo) => todo.id === openId);
  if (open.length === 0 && selected === undefined) return null;

  const dialog = selected ? (
    <UserTodoDialog
      environmentId={environmentId}
      todo={selected}
      openInThread={open}
      onSelect={setOpenId}
      onClose={() => setOpenId(null)}
    />
  ) : null;
  const count = (
    <span className="min-w-5 rounded-full bg-warning px-1.5 text-center text-2xs leading-5 font-semibold text-black tabular-nums">
      {open.length}
    </span>
  );
  const first = open[0];

  if (compact) {
    return (
      <ThreadDetailsSection
        headingId="thread-details-user-todos-heading"
        title={gt`To-do for you`}
        showHeading={false}
        data-thread-details-compact-rows
      >
        <div>
          {first ? (
            <ThreadDetailsControl onClick={() => setOpenId(first.id)}>
              <span className="shrink-0 text-warning-foreground">{gt`To-do`}</span>
              <span className="min-w-0 flex-1 truncate" dir={textDirection(first.title)}>
                {first.title}
              </span>
              {count}
            </ThreadDetailsControl>
          ) : null}
          {dialog}
        </div>
      </ThreadDetailsSection>
    );
  }

  return (
    <ThreadDetailsSection
      headingId="thread-details-user-todos-heading"
      title={gt`To-do for you`}
      attention
      actions={
        open.length > FOLDED_ROWS ? (
          <Button
            variant="ghost-muted"
            size="micro"
            aria-expanded={expanded}
            aria-label={expanded ? gt`Show fewer to-do items` : gt`Show all to-do items`}
            onClick={() => setExpanded((value) => !value)}
          >
            {count}
            <ChevronDownIcon
              aria-hidden
              className={cn("size-3 shrink-0 transition-transform", !expanded && "-rotate-90")}
            />
          </Button>
        ) : (
          count
        )
      }
    >
      <div className="flex max-h-64 flex-col overflow-y-auto">
        {(expanded ? open : open.slice(0, FOLDED_ROWS)).map((todo) => (
          <UserTodoRow key={todo.id} todo={todo} onOpen={() => setOpenId(todo.id)} />
        ))}
        {dialog}
      </div>
    </ThreadDetailsSection>
  );
}
