// Target 1: packages/shared/src/threadFindText.ts (searchableMessageSegments / searchablePlanSegments).
import { threadCorpus, type ThreadItem } from "./corpus.ts";
import { main } from "./harness.ts";

const CWD = "/repo/project";
const HOME = "<private:local-path>";
const SKILLS = [
  { name: "review", displayName: "Review" },
  { name: "deploy", displayName: "Deploy" },
];

await main<ThreadItem>({
  target: "threadFindText",
  exports: { searchableMessageSegments: 2, searchablePlanSegments: 5 },
  corpus: threadCorpus,
  run: (m, item) =>
    item.messages.map((msg) =>
      msg.kind === "plan"
        ? m.searchablePlanSegments(msg.text, CWD, "dark", msg.windowsDrivePaths, HOME)
        : m.searchableMessageSegments({ role: msg.role, text: msg.text, streaming: msg.streaming }, CWD, SKILLS, "dark", msg.windowsDrivePaths, HOME),
    ),
});
