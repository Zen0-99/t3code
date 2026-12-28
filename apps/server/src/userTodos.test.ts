import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as SqlClient from "effect/sql/SqlClient";

import { resolveAttachmentPath } from "./attachmentStore.ts";
import * as ServerConfig from "./config.ts";
import * as Sqlite from "./persistence/Sqlite.ts";
import * as UserTodos from "./userTodos.ts";

const layerThreads = Layer.effectDiscard(
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`INSERT OR IGNORE INTO orchestration_v2_projection_threads (
        thread_id, project_id, title, default_provider, runtime_mode, interaction_mode,
        created_at, updated_at, payload_json)
      VALUES ('thread-1', 'project-1', 'Ship it', 'codex', 'full-access', 'default',
        '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z', '{}')`;
  }),
);

const layer = UserTodos.layer.pipe(
  Layer.provideMerge(layerThreads),
  Layer.provideMerge(Sqlite.layerMemory),
  Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "t3-user-todos-" })),
  Layer.provideMerge(Layer.merge(NodeServices.layer, NodeCrypto.layerSecureRandom)),
);

const draft = {
  kind: "verify",
  title: "Check the header",
  body: "",
  options: [],
  multiple: false,
} as const;

it.layer(layer)("UserTodoService", (it) => {
  it.effect("keeps a copy of a named file and keeps the item through resolve and reopen", () =>
    Effect.gen(function* () {
      const todos = yield* UserTodos.UserTodoService;
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const config = yield* ServerConfig.ServerConfig;
      const directory = yield* fileSystem.makeTempDirectory();
      const source = path.join(directory, "header.png");
      yield* fileSystem.writeFileString(source, "png");
      const threadId = ThreadId.make("thread-1");

      const [id] = yield* todos.add({ threadId, items: [{ ...draft, files: [source] }] });
      yield* fileSystem.remove(source);
      const todo = yield* todos.get(id!);
      assert.strictEqual(todo.threadTitle, "Ship it");
      assert.strictEqual(todo.status, "open");
      const stored = resolveAttachmentPath({
        attachmentsDir: config.attachmentsDir,
        attachment: todo.attachments[0]!,
      });
      assert.strictEqual(yield* fileSystem.readFileString(stored!), "png");

      const newer = path.join(directory, "footer.png");
      yield* fileSystem.writeFileString(newer, "new");
      yield* todos.revise({ id: id!, threadId, files: [newer] });
      const [replaced] = (yield* todos.get(id!)).attachments;
      assert.strictEqual(replaced!.name, "footer.png");
      assert.isFalse(yield* fileSystem.exists(stored!));

      yield* todos.revise({ id: id!, threadId, multiple: true });
      assert.isTrue((yield* todos.get(id!)).multiple);

      yield* todos.setStatus({ id: id!, status: "done", answer: "Looks right" });
      yield* todos.setStatus({ id: id!, status: "open" });
      assert.strictEqual((yield* todos.get(id!)).answer, "Looks right");
    }),
  );

  it.effect("saves none of a batch with a missing file", () =>
    Effect.gen(function* () {
      const todos = yield* UserTodos.UserTodoService;
      const threadId = ThreadId.make("thread-1");
      const before = (yield* todos.list()).todos.length;
      const error = yield* todos
        .add({
          threadId,
          items: [
            { ...draft, files: [] },
            { ...draft, files: ["relative/path.png"] },
          ],
        })
        .pipe(Effect.flip);
      assert.include(error.message, "absolute path");
      assert.strictEqual((yield* todos.list()).todos.length, before);
    }),
  );
});
