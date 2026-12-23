import { CommandId, MessageId, UserTodoError, type UserTodoAnswerInput } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import * as ThreadMessageIntake from "./orchestration-v2/ThreadMessageIntake.ts";
import * as UserTodos from "./userTodos.ts";

/** Sends the user's answer to the item's thread, then closes the item. */
export const answerUserTodo = Effect.fn("UserTodos.answer")(function* ({
  id,
  text,
  attachments,
}: UserTodoAnswerInput) {
  if (text.trim() === "" && attachments.length === 0) {
    return yield* new UserTodoError({ message: "Write an answer or attach a file.", todoId: id });
  }
  const todos = yield* UserTodos.UserTodoService;
  const todo = yield* todos.get(id);
  const send = yield* ThreadMessageIntake.makeAttachmentSender;
  // One key per version of the item, so a repeated click sends once.
  const key = `user-todo:${id}:${todo.updatedAt}`;
  yield* send({
    projectId: todo.projectId,
    threadId: todo.threadId,
    commandId: CommandId.make(`command:${key}`),
    messageId: MessageId.make(`message:${key}`),
    text: `Re: to-do "${todo.title}"\n\n${text.trim()}`.trim(),
    attachments,
    mode: "auto",
    createdBy: "user",
    creationSource: "web",
    retryable: true,
  }).pipe(
    Effect.mapError(
      (cause) =>
        new UserTodoError({
          message: "Could not send the answer to the thread.",
          todoId: id,
          cause,
        }),
    ),
  );
  return yield* todos.setStatus({ id, status: "done", answer: text.trim() });
});
