import {
  ChatAttachment,
  PROVIDER_SEND_TURN_MAX_FILE_BYTES,
  PROVIDER_SEND_TURN_MAX_IMAGE_BYTES,
} from "@t3tools/contracts/chatAttachment";
import { type ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  USER_TODO_MAX_OPEN_PER_THREAD,
  UserTodo,
  UserTodoError,
  UserTodoId,
  type UserTodoKind,
  type UserTodoListResult,
  type UserTodoMutationResult,
  UserTodoOptions,
  type UserTodoStatus,
} from "@t3tools/contracts/userTodo";
import { mediaMimeTypeFromExtension } from "@t3tools/shared/mediaPreview";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as PubSub from "effect/PubSub";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";
import * as Stream from "effect/Stream";

import { createAttachmentId, resolveAttachmentPath } from "./attachmentStore.ts";
import * as ServerConfig from "./config.ts";

/** Resolved items kept in the list, so one closed by mistake can be reopened. */
const RECENT_RESOLVED_LIMIT = 50;

export interface UserTodoDraft {
  readonly kind: UserTodoKind;
  readonly title: string;
  readonly body: string;
  readonly options: ReadonlyArray<string>;
  readonly multiple: boolean;
  /** Absolute paths, copied into attachment storage. */
  readonly files: ReadonlyArray<string>;
}

export class UserTodoService extends Context.Service<
  UserTodoService,
  {
    readonly list: () => Effect.Effect<UserTodoListResult, UserTodoError>;
    readonly subscribeList: () => Stream.Stream<UserTodoListResult, UserTodoError>;
    readonly get: (id: UserTodoId) => Effect.Effect<UserTodo, UserTodoError>;
    readonly listThread: (threadId: ThreadId) => Effect.Effect<UserTodoListResult, UserTodoError>;
    readonly add: (input: {
      readonly threadId: ThreadId;
      readonly items: ReadonlyArray<UserTodoDraft>;
    }) => Effect.Effect<ReadonlyArray<UserTodoId>, UserTodoError>;
    /** An agent's edit of an item still open on its own thread. */
    readonly revise: (input: {
      readonly id: UserTodoId;
      readonly threadId: ThreadId;
      readonly title?: string | undefined;
      readonly body?: string | undefined;
      readonly options?: ReadonlyArray<string> | undefined;
      readonly multiple?: boolean | undefined;
      /** Replaces what the item showed. */
      readonly files?: ReadonlyArray<string> | undefined;
      readonly withdraw?: boolean | undefined;
    }) => Effect.Effect<UserTodoMutationResult, UserTodoError>;
    readonly setStatus: (input: {
      readonly id: UserTodoId;
      readonly status: UserTodoStatus;
      readonly answer?: string | undefined;
    }) => Effect.Effect<UserTodoMutationResult, UserTodoError>;
  }
>()("t3/userTodos/UserTodoService") {}

const Row = Schema.Struct({
  ...UserTodo.fields,
  options: Schema.fromJsonString(UserTodoOptions),
  multiple: Schema.BooleanFromBit,
  attachments: Schema.fromJsonString(UserTodo.fields.attachments),
  answer: Schema.NullOr(Schema.String),
});
const decodeRows = Schema.decodeUnknownEffect(Schema.Array(Row));
const encodeOptions = Schema.encodeEffect(Schema.fromJsonString(UserTodoOptions));
const encodeAttachments = Schema.encodeEffect(Schema.fromJsonString(Schema.Array(ChatAttachment)));

const toTodo = ({ answer, ...row }: typeof Row.Type): UserTodo => ({
  ...row,
  ...(answer === null ? {} : { answer }),
});

const fail = (message: string, extra?: { todoId?: UserTodoId; cause?: unknown }) =>
  new UserTodoError({ message, ...extra });

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const random = yield* SecureRandom.SecureRandom;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const config = yield* ServerConfig.ServerConfig;
  const changes = yield* PubSub.sliding<void>(1);
  const notifyChanged = PubSub.publish(changes, undefined).pipe(Effect.asVoid);

  // Not a numbered migration: this fork's next id would collide with upstream's, and the
  // migrator would then skip upstream's.
  yield* sql`
    CREATE TABLE IF NOT EXISTS user_todos (
      todo_id TEXT PRIMARY KEY,
      thread_id TEXT NOT NULL,
      kind TEXT NOT NULL,
      multiple INTEGER NOT NULL DEFAULT 0,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      options_json TEXT NOT NULL,
      attachments_json TEXT NOT NULL,
      status TEXT NOT NULL,
      answer TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `.pipe(Effect.orDie);

  const columns = sql`t.todo_id AS "id", t.thread_id AS "threadId", th.title AS "threadTitle",
    th.project_id AS "projectId", t.kind, t.title, t.body, t.options_json AS "options", t.multiple,
    t.attachments_json AS "attachments", t.status, t.answer,
    t.created_at AS "createdAt", t.updated_at AS "updatedAt"`;
  const source = sql`user_todos t
    JOIN orchestration_v2_projection_threads th
      ON th.thread_id = t.thread_id AND th.deleted_at IS NULL`;

  const readRows = (query: Effect.Effect<ReadonlyArray<unknown>, SqlError.SqlError>) =>
    query.pipe(
      Effect.flatMap(decodeRows),
      Effect.map((rows) => ({ todos: rows.map(toTodo) })),
      Effect.mapError((cause) => fail("Could not read to-do items.", { cause })),
    );

  const list = Effect.fn("UserTodoService.list")(function* () {
    return yield* readRows(sql`
      SELECT ${columns} FROM ${source}
      WHERE t.status = 'open' OR t.todo_id IN (
        SELECT todo_id FROM user_todos WHERE status != 'open'
        ORDER BY updated_at DESC LIMIT ${RECENT_RESOLVED_LIMIT}
      )
      ORDER BY t.created_at, t.rowid
    `);
  });

  const listThread = Effect.fn("UserTodoService.listThread")(function* (threadId: ThreadId) {
    return yield* readRows(sql`
      SELECT ${columns} FROM ${source}
      WHERE t.thread_id = ${threadId}
      ORDER BY t.status != 'open', t.created_at, t.rowid
      LIMIT 100
    `);
  });

  const get = Effect.fn("UserTodoService.get")(function* (id: UserTodoId) {
    const { todos } = yield* readRows(sql`
      SELECT ${columns} FROM ${source} WHERE t.todo_id = ${id}
    `);
    const [todo] = todos;
    if (todo === undefined) return yield* fail(`No to-do item has id ${id}.`, { todoId: id });
    return todo;
  });

  const subscribeList: UserTodoService["Service"]["subscribeList"] = () =>
    Stream.unwrap(
      Effect.gen(function* () {
        // Subscribe before reading so a change between the two is not lost.
        const subscription = yield* PubSub.subscribe(changes);
        return Stream.concat(
          Stream.fromEffect(list()),
          Stream.fromSubscription(subscription).pipe(Stream.mapEffect(() => list())),
        );
      }),
    );

  /** Checks and copies one file an agent named, so it outlives the worktree it came from. */
  const storeFile = Effect.fn("UserTodoService.storeFile")(function* (
    threadId: ThreadId,
    filePath: string,
  ) {
    if (!path.isAbsolute(filePath)) return yield* fail(`Not an absolute path: ${filePath}`);
    const info = yield* fileSystem
      .stat(filePath)
      .pipe(Effect.mapError((cause) => fail(`Cannot read ${filePath}`, { cause })));
    if (info.type !== "File") return yield* fail(`Not a file: ${filePath}`);
    const sizeBytes = Number(info.size);
    if (sizeBytes < 1 || sizeBytes > PROVIDER_SEND_TURN_MAX_FILE_BYTES) {
      return yield* fail(`${filePath} is empty or larger than 50 MB.`);
    }
    const extension = path.extname(filePath).toLowerCase();
    const mimeType = mediaMimeTypeFromExtension(extension) ?? "application/octet-stream";
    const id = createAttachmentId(threadId, extension);
    if (id === null) return yield* fail("Invalid thread id.");
    const attachment: ChatAttachment = {
      type:
        mimeType.startsWith("image/") && sizeBytes <= PROVIDER_SEND_TURN_MAX_IMAGE_BYTES
          ? "image"
          : "file",
      id,
      name: path.basename(filePath).slice(-255),
      mimeType,
      sizeBytes,
    };
    const target = resolveAttachmentPath({ attachmentsDir: config.attachmentsDir, attachment });
    if (target === null) return yield* fail(`Cannot store ${filePath}`);
    yield* fileSystem.makeDirectory(config.attachmentsDir, { recursive: true }).pipe(
      Effect.andThen(fileSystem.copyFile(filePath, target)),
      Effect.mapError((cause) => fail(`Could not copy ${filePath}`, { cause })),
    );
    return { attachment, target };
  });

  const removeFiles = (files: ReadonlyArray<string>) =>
    Effect.forEach(files, (file) => fileSystem.remove(file, { force: true }), {
      discard: true,
    }).pipe(Effect.ignore);

  const add: UserTodoService["Service"]["add"] = Effect.fn("UserTodoService.add")(function* ({
    threadId,
    items,
  }) {
    const counted = yield* sql<{ count: number }>`
      SELECT COUNT(*) AS "count" FROM user_todos WHERE thread_id = ${threadId} AND status = 'open'
    `.pipe(Effect.mapError((cause) => fail("Could not read to-do items.", { cause })));
    if ((counted[0]?.count ?? 0) + items.length > USER_TODO_MAX_OPEN_PER_THREAD) {
      return yield* fail(
        `A thread holds ${USER_TODO_MAX_OPEN_PER_THREAD} open to-do items. Withdraw stale ones with t3_todo_update.`,
      );
    }
    const now = DateTime.formatIso(yield* DateTime.now);
    const copied: Array<string> = [];
    const write = Effect.gen(function* () {
      const rows = [];
      for (const item of items) {
        const stored = [];
        for (const file of item.files) {
          const result = yield* storeFile(threadId, file);
          copied.push(result.target);
          stored.push(result.attachment);
        }
        rows.push({
          id: UserTodoId.make(`todo:${yield* random.uuidV4()}`),
          item,
          options: yield* encodeOptions(item.options),
          attachments: yield* encodeAttachments(stored),
        });
      }
      yield* sql.withTransaction(
        Effect.forEach(
          rows,
          ({ id, item, options, attachments }) => sql`
            INSERT INTO user_todos (todo_id, thread_id, kind, title, body, options_json,
              multiple, attachments_json, status, answer, created_at, updated_at)
            VALUES (${id}, ${threadId}, ${item.kind}, ${item.title}, ${item.body}, ${options},
              ${item.multiple ? 1 : 0}, ${attachments}, 'open', NULL, ${now}, ${now})
          `,
          { discard: true },
        ),
      );
      return rows.map((row) => row.id);
    });
    return yield* write.pipe(
      // Nothing references the copies of a batch that was not saved.
      Effect.onError(() => removeFiles(copied)),
      Effect.mapError((cause) =>
        cause._tag === "UserTodoError" ? cause : fail("Could not save the to-do items.", { cause }),
      ),
      Effect.tap(() => notifyChanged),
    );
  });

  const revise: UserTodoService["Service"]["revise"] = Effect.fn("UserTodoService.revise")(
    function* ({ id, threadId, title, body, options, multiple, files, withdraw }) {
      const now = DateTime.formatIso(yield* DateTime.now);
      const noSuchItem = fail(`This thread has no open to-do item with id ${id}.`, { todoId: id });
      const current = yield* get(id).pipe(Effect.mapError(() => noSuchItem));
      if (current.threadId !== threadId || current.status !== "open") return yield* noSuchItem;
      const copied: Array<string> = [];
      const write = Effect.gen(function* () {
        const stored = [];
        for (const file of files ?? []) {
          const result = yield* storeFile(threadId, file);
          copied.push(result.target);
          stored.push(result.attachment);
        }
        const optionsJson = options === undefined ? null : yield* encodeOptions(options);
        const attachmentsJson = files === undefined ? null : yield* encodeAttachments(stored);
        const updated = yield* sql<{ id: string }>`
          UPDATE user_todos SET
            title = COALESCE(${title ?? null}, title),
            body = COALESCE(${body ?? null}, body),
            options_json = COALESCE(${optionsJson}, options_json),
            multiple = COALESCE(${multiple === undefined ? null : multiple ? 1 : 0}, multiple),
            attachments_json = COALESCE(${attachmentsJson}, attachments_json),
            status = ${withdraw === true ? "dismissed" : "open"},
            updated_at = ${now}
          WHERE todo_id = ${id} AND thread_id = ${threadId} AND status = 'open'
          RETURNING todo_id AS "id"
        `;
        // The user may have closed it since it was read.
        if (updated.length === 0) return yield* noSuchItem;
      });
      yield* write.pipe(
        Effect.onError(() => removeFiles(copied)),
        Effect.mapError((cause) =>
          cause._tag === "UserTodoError"
            ? cause
            : fail("Could not save the to-do item.", { todoId: id, cause }),
        ),
      );
      if (files !== undefined) {
        yield* removeFiles(
          current.attachments.flatMap(
            (attachment) =>
              resolveAttachmentPath({ attachmentsDir: config.attachmentsDir, attachment }) ?? [],
          ),
        );
      }
      yield* notifyChanged;
      return { id };
    },
  );

  const setStatus: UserTodoService["Service"]["setStatus"] = Effect.fn("UserTodoService.setStatus")(
    function* ({ id, status, answer }) {
      const now = DateTime.formatIso(yield* DateTime.now);
      const updated = yield* sql<{ id: string }>`
      UPDATE user_todos
      SET status = ${status}, answer = COALESCE(${answer ?? null}, answer), updated_at = ${now}
      WHERE todo_id = ${id}
      RETURNING todo_id AS "id"
    `.pipe(
        Effect.mapError((cause) => fail("Could not save the to-do item.", { todoId: id, cause })),
      );
      if (updated.length === 0) {
        return yield* fail(`No to-do item has id ${id}.`, { todoId: id });
      }
      yield* notifyChanged;
      return { id };
    },
  );

  return UserTodoService.of({ list, subscribeList, get, listThread, add, revise, setStatus });
});

export const layer = Layer.effect(UserTodoService, make);
