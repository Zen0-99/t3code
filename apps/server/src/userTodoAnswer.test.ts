import { assert, it } from "@effect/vitest";
import type { UserTodo, UserTodoReply } from "@t3tools/contracts/userTodo";

import { replyMessage } from "./userTodoAnswer.ts";

const entry = (title: string, action: UserTodoReply["action"], text = "") => ({
  todo: { title } as UserTodo,
  reply: { action, text, attachments: [] } as unknown as UserTodoReply,
});

it("reads as a plain reply for one answer", () => {
  assert.strictEqual(
    replyMessage([entry("Pick a header", "answer", "Header A")]),
    'Re: to-do "Pick a header"\n\nHeader A',
  );
});

it("lists every item and what happened to it in one message", () => {
  assert.strictEqual(
    replyMessage([
      entry("Pick a header", "answer", "Header A"),
      entry("Check the phone", "done"),
      entry("Send hours", "dismiss", "Not needed"),
    ]),
    [
      "Re: 3 to-do items",
      '1. "Pick a header"\nHeader A',
      '2. "Check the phone"\nMarked done.',
      '3. "Send hours"\nDismissed.\nNot needed',
    ].join("\n\n"),
  );
});
