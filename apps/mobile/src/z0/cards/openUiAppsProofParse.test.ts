import { createParser } from "@openuidev/lang-core";
import { createLibrary, defineComponent } from "@openuidev/react-lang";
import { inspectParsedChartBoard } from "@t3tools/z0-openui/openui-charts";
import { describe, expect, it } from "vite-plus/test";
import { z } from "zod/v4";

import {
  mailListProps,
  pullRequestProps,
  rideOptionsProps,
  routeProps,
} from "../openui/appCardProps";
import { OPENUI_APPS_PROOF_CODE } from "./openUiAppsProof";

// Stub components keep react-native out of the test; the schemas are the production ones, so
// this parses OPENUI_APPS_PROOF_CODE with the same lang-core parser and validators as the device.
const stub = () => null;
const card = <T extends z.ZodObject>(name: string, props: T) =>
  defineComponent({ name, description: name, props, component: stub });
const RideOptions = card("RideOptions", rideOptionsProps);
const MailList = card("MailList", mailListProps);
const Route = card("Route", routeProps);
const PullRequest = card("PullRequest", pullRequestProps);
const Board = defineComponent({
  name: "Board",
  description: "Board",
  props: z.object({
    title: z.string(),
    summary: z.string(),
    panels: z.array(z.union([RideOptions.ref, MailList.ref, Route.ref, PullRequest.ref])).min(1),
  }),
  component: stub,
});
const library = createLibrary({
  components: [Board, RideOptions, MailList, Route, PullRequest],
  root: "Board",
});
const panelSchemas = {
  RideOptions: (value: unknown) => rideOptionsProps.safeParse(value),
  MailList: (value: unknown) => mailListProps.safeParse(value),
  Route: (value: unknown) => routeProps.safeParse(value),
  PullRequest: (value: unknown) => pullRequestProps.safeParse(value),
} as never;

describe("OPENUI_APPS_PROOF_CODE against the live parser", () => {
  const parsed = createParser(library.toJSONSchema(), library.root).parse(OPENUI_APPS_PROOF_CODE);

  it("is accepted by the chart board inspector", () => {
    expect(inspectParsedChartBoard(parsed as never, panelSchemas)).toEqual({ kind: "ready" });
  });

  it("delivers Route initialStep 1 and no optional-prop rejection", () => {
    const panels = (
      parsed.root as unknown as { props: { panels: { typeName: string; props: unknown }[] } }
    ).props.panels;
    const route = panels.find((panel) => panel.typeName === "Route")!;
    const result = routeProps.safeParse(route.props);
    expect(result.success).toBe(true);
    expect(result.success && result.data.initialStep).toBe(1);
  });
});
