import * as Schema from "effect/Schema";

import {
  ForwardCompatibleArray,
  IsoDateTime,
  ProjectId,
  ThreadId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";
import { ChatAttachment } from "./chatAttachment.ts";

export const USER_TODO_MAX_OPEN_PER_THREAD = 30;

export const UserTodoId = TrimmedNonEmptyString.check(Schema.isMaxLength(64)).pipe(
  Schema.brand("UserTodoId"),
);
export type UserTodoId = typeof UserTodoId.Type;

export const UserTodoKind = Schema.Literals(["decide", "verify", "do"]);
export type UserTodoKind = typeof UserTodoKind.Type;

export const UserTodoStatus = Schema.Literals(["open", "done", "dismissed"]);
export type UserTodoStatus = typeof UserTodoStatus.Type;

export const UserTodoTitle = TrimmedNonEmptyString.check(Schema.isMaxLength(120));
export const UserTodoBody = Schema.String.check(Schema.isMaxLength(8000));
export const UserTodoOptions = Schema.Array(
  TrimmedNonEmptyString.check(Schema.isMaxLength(120)),
).check(Schema.isMaxLength(12));

export const UserTodo = Schema.Struct({
  id: UserTodoId,
  threadId: ThreadId,
  threadTitle: Schema.String,
  projectId: ProjectId,
  kind: UserTodoKind,
  title: UserTodoTitle,
  body: UserTodoBody,
  options: UserTodoOptions,
  /** Whether more than one option may be picked. */
  multiple: Schema.Boolean,
  attachments: ForwardCompatibleArray(ChatAttachment),
  status: UserTodoStatus,
  answer: Schema.optional(Schema.String),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type UserTodo = typeof UserTodo.Type;

export const UserTodoListInput = Schema.Struct({});
export const UserTodoListResult = Schema.Struct({
  todos: ForwardCompatibleArray(UserTodo),
});
export type UserTodoListResult = typeof UserTodoListResult.Type;

export const UserTodoSetStatusInput = Schema.Struct({ id: UserTodoId, status: UserTodoStatus });
export type UserTodoSetStatusInput = typeof UserTodoSetStatusInput.Type;

export const UserTodoReply = Schema.Struct({
  id: UserTodoId,
  /** answer: text or files for the agent. done and dismiss: closed, and the message says so. */
  action: Schema.Literals(["answer", "done", "dismiss"]),
  text: Schema.String.check(Schema.isMaxLength(20_000)),
  /** Pending uploads, claimed for the item's thread when the answer is sent. */
  attachments: Schema.Array(ChatAttachment).check(Schema.isMaxLength(8)),
});
export type UserTodoReply = typeof UserTodoReply.Type;

/** Replies to open items of one thread, which reach it as a single message. */
export const UserTodoAnswerInput = Schema.Struct({
  replies: Schema.Array(UserTodoReply).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(USER_TODO_MAX_OPEN_PER_THREAD),
  ),
});
export type UserTodoAnswerInput = typeof UserTodoAnswerInput.Type;

export const UserTodoMutationResult = Schema.Struct({ id: UserTodoId });
export type UserTodoMutationResult = typeof UserTodoMutationResult.Type;

export class UserTodoError extends Schema.TaggedError<UserTodoError>()("UserTodoError", {
  message: Schema.String,
  todoId: Schema.optional(UserTodoId),
  cause: Schema.optional(Schema.Defect()),
}) {}
