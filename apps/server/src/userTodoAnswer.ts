import { CommandId, MessageId } from "@t3tools/contracts/baseSchemas";
import {
  UserTodoError,
  type UserTodo,
  type UserTodoAnswerInput,
  type UserTodoReply,
} from "@t3tools/contracts/userTodo";
import * as Effect from "effect/Effect";

import * as ThreadMessageIntake from "./orchestration-v2/ThreadMessageIntake.ts";
import * as UserTodos from "./userTodos.ts";

interface Replied {
  readonly todo: UserTodo;
  readonly reply: UserTodoReply;
}

const section = ({ reply }: Replied) => {
  const state =
    reply.action === "done" ? "Marked done." : reply.action === "dismiss" ? "Dismissed." : "";
  const files = reply.attachments.map((attachment) => attachment.name).join(", ");
  return [state, reply.text.trim(), files ? `Files: ${files}` : ""].filter(Boolean).join("\n");
};

/** The one message the thread gets for what the user did with its items. */
export const replyMessage = (replied: ReadonlyArray<Replied>): string => {
  const [first] = replied;
  if (replied.length === 1 && first!.reply.action === "answer") {
    return `Re: to-do "${first!.todo.title}"\n\n${first!.reply.text.trim()}`.trim();
  }
  return [
    `Re: ${replied.length} to-do ${replied.length === 1 ? "item" : "items"}`,
    ...replied.map((entry, index) => `${index + 1}. "${entry.todo.title}"\n${section(entry)}`),
  ].join("\n\n");
};

/** Sends the user's replies to their thread as one message, then closes the items. */
export const answerUserTodo = Effect.fn("UserTodos.answer")(function* ({
  replies,
}: UserTodoAnswerInput) {
  const todos = yield* UserTodos.UserTodoService;
  const replied: Array<Replied> = [];
  for (const reply of replies) {
    const todo = yield* todos.get(reply.id);
    const problem =
      todo.status !== "open"
        ? `"${todo.title}" is no longer open. Check the list and send again.`
        : replied.length > 0 && replied[0]!.todo.threadId !== todo.threadId
          ? "One message goes to one thread."
          : reply.action === "answer" && !reply.text.trim() && reply.attachments.length === 0
            ? "Write an answer or attach a file."
            : null;
    if (problem !== null) return yield* new UserTodoError({ message: problem, todoId: reply.id });
    replied.push({ todo, reply });
  }
  const { todo } = replied[0]!;
  const send = yield* ThreadMessageIntake.makeAttachmentSender;
  // One key per version of the items, so a repeated click sends once.
  const key = `user-todo:${replied.map((entry) => `${entry.todo.id}@${entry.todo.updatedAt}`).join(",")}`;
  yield* send({
    projectId: todo.projectId,
    threadId: todo.threadId,
    commandId: CommandId.make(`command:${key}`),
    messageId: MessageId.make(`message:${key}`),
    text: replyMessage(replied),
    attachments: replied.flatMap((entry) => entry.reply.attachments),
    mode: "auto",
    createdBy: "user",
    creationSource: "web",
    retryable: true,
  }).pipe(
    Effect.mapError(
      (cause) =>
        new UserTodoError({
          message: "Could not send the answer to the thread.",
          todoId: todo.id,
          cause,
        }),
    ),
  );
  for (const { reply } of replied) {
    yield* todos.setStatus({
      id: reply.id,
      status: reply.action === "dismiss" ? "dismissed" : "done",
      answer: reply.text.trim() || undefined,
    });
  }
  return { id: todo.id };
});
