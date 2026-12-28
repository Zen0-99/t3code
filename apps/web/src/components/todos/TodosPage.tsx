import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { UserTodo, UserTodoId } from "@t3tools/contracts/userTodo";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT, useMessages } from "gt-react";
import { useState } from "react";

import { isElectron } from "../../env";
import { useEnvironments } from "../../state/environments";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { buildThreadRouteParams } from "../../threadRoutes";
import { SidebarInset } from "../ui/sidebar";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { UserTodoDialog } from "./UserTodoDialog";
import { UserTodoRow } from "./UserTodoRow";

const byThread = (todos: ReadonlyArray<UserTodo>) => {
  const groups = new Map<string, Array<UserTodo>>();
  for (const todo of todos) {
    const group = groups.get(todo.threadId);
    if (group) group.push(todo);
    else groups.set(todo.threadId, [todo]);
  }
  return [...groups.values()];
};

function EnvironmentTodos({
  environmentId,
  label,
}: {
  readonly environmentId: EnvironmentId;
  readonly label: string | null;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const query = useEnvironmentQuery(
    serverEnvironment.userTodosLive({ environmentId, input: {} }),
    useMessages(),
  );
  const [openId, setOpenId] = useState<UserTodoId | null>(null);
  const todos = query.data?.todos ?? [];
  const open = todos.filter((todo) => todo.status === "open");
  const closed = todos
    .filter((todo) => todo.status !== "open")
    .toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const selected = todos.find((todo) => todo.id === openId);

  const openThread = (todo: UserTodo) => {
    setOpenId(null);
    void navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams({ environmentId, threadId: todo.threadId }),
    });
  };

  return (
    <section className="flex flex-col gap-4">
      {label ? <h2 className="text-sm font-semibold">{label}</h2> : null}
      {query.error !== null ? (
        <p className="text-destructive text-sm">{query.error}</p>
      ) : query.data !== null && open.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          <T>Nothing is waiting on you.</T>
        </p>
      ) : null}
      {byThread(open).map((group) => (
        <div key={group[0]!.threadId}>
          <button
            type="button"
            className="px-2.5 text-muted-foreground text-xs hover:underline"
            onClick={() => openThread(group[0]!)}
          >
            {group[0]!.threadTitle}
          </button>
          {group.map((todo) => (
            <UserTodoRow key={todo.id} todo={todo} onOpen={() => setOpenId(todo.id)} />
          ))}
        </div>
      ))}
      {closed.length > 0 ? (
        <details>
          <summary className="cursor-pointer px-2.5 text-muted-foreground text-xs">
            {gt`Recently closed`}
          </summary>
          {closed.map((todo) => (
            <UserTodoRow key={todo.id} todo={todo} onOpen={() => setOpenId(todo.id)} />
          ))}
        </details>
      ) : null}
      {selected ? (
        <UserTodoDialog
          environmentId={environmentId}
          todo={selected}
          openInThread={open.filter((todo) => todo.threadId === selected.threadId)}
          onSelect={setOpenId}
          onClose={() => setOpenId(null)}
          onOpenThread={openThread}
        />
      ) : null}
    </section>
  );
}

export function TodosPage() {
  const { environments } = useEnvironments();
  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden">
      <WorkspacePageHeader electron={isElectron} className="border-b">
        <h1 className="text-sm font-medium">
          <T>To-do</T>
        </h1>
      </WorkspacePageHeader>
      <div className="scrollbar-gutter-both min-h-0 flex-1 overflow-y-auto p-4">
        <div className="mx-auto flex max-w-2xl flex-col gap-8">
          {environments.map((environment) => (
            <EnvironmentTodos
              key={environment.environmentId}
              environmentId={environment.environmentId}
              label={environments.length > 1 ? environment.label : null}
            />
          ))}
        </div>
      </div>
    </SidebarInset>
  );
}
