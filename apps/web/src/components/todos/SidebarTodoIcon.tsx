import { useAtomValue } from "@effect/atom-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as Option from "effect/Option";
import { ListTodoIcon } from "lucide-react";

import { usePrimaryEnvironmentId } from "../../state/environments";
import { serverEnvironment } from "../../state/server";

const NO_COUNT = Atom.make(0);
const openCountAtom = Atom.family(
  (environmentId: Parameters<typeof serverEnvironment.userTodosLive>[0]["environmentId"]) =>
    Atom.make((get) =>
      Option.match(
        AsyncResult.value(get(serverEnvironment.userTodosLive({ environmentId, input: {} }))),
        {
          onNone: () => 0,
          onSome: ({ todos }) => todos.filter((todo) => todo.status === "open").length,
        },
      ),
    ),
);

export function SidebarTodoIcon() {
  const environmentId = usePrimaryEnvironmentId();
  const count = useAtomValue(environmentId === null ? NO_COUNT : openCountAtom(environmentId));
  return (
    <>
      <ListTodoIcon />
      {count > 0 ? (
        <span
          aria-hidden
          className="absolute -top-0.5 -right-0.5 min-w-3.5 rounded-full bg-warning px-0.5 text-center text-3xs leading-3.5 font-semibold text-black ring-2 ring-sidebar"
        >
          {count > 99 ? "99+" : count}
        </span>
      ) : null}
    </>
  );
}
