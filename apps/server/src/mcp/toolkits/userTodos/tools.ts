import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import {
  UserTodo,
  UserTodoBody,
  UserTodoId,
  UserTodoKind,
  UserTodoOptions,
  UserTodoStatus,
  UserTodoTitle,
} from "@t3tools/contracts/userTodo";
import * as Schema from "effect/Schema";
import * as McpSchema from "effect/ai/McpSchema";
import * as Tool from "effect/ai/Tool";
import * as Toolkit from "effect/ai/Toolkit";

import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as UserTodos from "../../../userTodos.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

const shared = {
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    UserTodos.UserTodoService,
  ],
};

const Files = Schema.Array(Schema.String).check(Schema.isMaxLength(8)).annotate({
  description:
    "Absolute paths of images, videos, documents or self-contained HTML pages (interactive ones too) to show in the item. They are copied, so prefer this to linking them in body.",
});

const Item = Schema.Struct({
  kind: UserTodoKind.annotate({
    description: "decide: a choice to make. verify: check a result. do: a task only they can do.",
  }),
  title: UserTodoTitle.annotate({ description: "What is needed, in one line." }),
  body: Schema.optional(
    UserTodoBody.annotate({
      description:
        "Markdown. The reader may return days later: give the context, what to look at and what depends on it.",
    }),
  ),
  options: Schema.optional(
    UserTodoOptions.annotate({
      description: "Answers to pick from, shown as buttons. Do not list them again in body.",
    }),
  ),
  multiple: Schema.optional(
    Schema.Boolean.annotate({ description: "true if several options may be picked." }),
  ),
  files: Schema.optional(Files),
});

// Items belong to the caller's thread and change nothing in its workspace, so read-only
// sandboxes and plan mode may file them.
const TodoAddTool = Tool.make("t3_todo_add", {
  ...shared,
  description:
    "Add to the user's to-do list for this thread: decisions, checks and tasks only they can do that you are not waiting on. The list outlives the chat. An answer they write arrives here as a message; marking done or dismissing sends nothing, so read the status of the earlier items returned and withdraw stale ones. Carry on with work that does not depend on it.",
  parameters: Schema.Struct({
    items: Schema.Array(Item).check(Schema.isMinLength(1), Schema.isMaxLength(10)),
  }),
  success: Schema.Struct({
    ids: Schema.Array(UserTodoId),
    earlier: Schema.Array(
      Schema.Struct({ id: UserTodoId, title: UserTodoTitle, status: UserTodoStatus }),
    ),
  }),
})
  .annotate(Tool.Title, "Add to the user's to-do list")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, false)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromClientsAndSubagents);

const TodoListTool = Tool.make("t3_todo_list", {
  ...shared,
  description: "This thread's to-do items for the user, with their status and answers.",
  success: Schema.Struct({ todos: Schema.Array(UserTodo) }),
})
  .annotate(Tool.Title, "List to-do items")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromClientsAndSubagents);

const TodoUpdateTool = Tool.make("t3_todo_update", {
  ...shared,
  description:
    "Edit an open to-do item of this thread, or withdraw one that no longer matters. Only the user marks items done.",
  parameters: Schema.Struct({
    id: UserTodoId,
    title: Schema.optional(UserTodoTitle),
    body: Schema.optional(UserTodoBody),
    options: Schema.optional(UserTodoOptions),
    multiple: Schema.optional(Schema.Boolean),
    files: Schema.optional(Files),
    withdraw: Schema.optional(Schema.Boolean),
  }),
  success: Schema.Struct({ id: UserTodoId }),
})
  .annotate(Tool.Title, "Update a to-do item")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromClientsAndSubagents);

export const UserTodoToolkit = Toolkit.make(TodoAddTool, TodoListTool, TodoUpdateTool);
