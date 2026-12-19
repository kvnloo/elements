import * as Effect from "effect/Effect";
import { Command } from "effect/cli";

import { runReaddirHelper } from "../fs/IsolatedReaddir.ts";

/** Single-executable builds have no `node -e`, so the directory helper is this hidden subcommand. */
export const fsHelperCommand = Command.make("__fs-helper").pipe(
  Command.unlisted,
  Command.withHandler(() =>
    Effect.callback<void>(() => {
      runReaddirHelper();
    }),
  ),
);
