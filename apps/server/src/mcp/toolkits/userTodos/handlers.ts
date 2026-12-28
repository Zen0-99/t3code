import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import { type UserTodoError } from "@t3tools/contracts/userTodo";
import * as Effect from "effect/Effect";

import * as UserTodos from "../../../userTodos.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { UserTodoToolkit } from "./tools.ts";

const toFailure = (error: UserTodoError) =>
  new OrchestratorMcpFailure({ code: "invalid_request", message: error.message });

const context = Effect.gen(function* () {
  const scope = yield* McpInvocationContext.McpInvocationContext;
  const { thread } = yield* McpInvocationContext.requireThreadScope(scope, "This tool");
  return { threadId: thread.threadId, todos: yield* UserTodos.UserTodoService };
});

export const layer = McpToolAccess.toLayer(UserTodoToolkit, {
  t3_todo_add: McpToolAccess.actsAsCaller(({ items }) =>
    Effect.gen(function* () {
      const { threadId, todos } = yield* context;
      const ids = yield* todos
        .add({
          threadId,
          items: items.map((item) => ({
            kind: item.kind,
            title: item.title,
            body: item.body ?? "",
            options: item.options ?? [],
            multiple: item.multiple ?? false,
            files: item.files ?? [],
          })),
        })
        .pipe(Effect.mapError(toFailure));
      // What became of earlier items, which saves a t3_todo_list call.
      const listed = yield* todos.listThread(threadId).pipe(Effect.mapError(toFailure));
      const before = listed.todos.filter((todo) => !ids.includes(todo.id));
      const closed = before
        .filter((todo) => todo.status !== "open")
        .toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        .slice(0, 10);
      const earlier = [...before.filter((todo) => todo.status === "open"), ...closed].map(
        ({ id, title, status }) => ({ id, title, status }),
      );
      return { ids, earlier };
    }),
  ),
  t3_todo_list: McpToolAccess.readsAsCaller(() =>
    Effect.gen(function* () {
      const { threadId, todos } = yield* context;
      return yield* todos.listThread(threadId).pipe(Effect.mapError(toFailure));
    }),
  ),
  t3_todo_update: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const { threadId, todos } = yield* context;
      return yield* todos.revise({ ...input, threadId }).pipe(Effect.mapError(toFailure));
    }),
  ),
});
