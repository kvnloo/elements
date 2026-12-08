import { defineComponent } from "@openuidev/react-lang";
import { APP_CARD_DESCRIPTIONS as DESCRIPTIONS } from "@t3tools/z0-openui/openui-app-cards";

import { MailListCard } from "./MailListCard";
import { PullRequestCard } from "./PullRequestCard";
import { RideOptionsCard } from "./RideOptionsCard";
import { RouteCard } from "./RouteCard";
import { mailListProps, pullRequestProps, rideOptionsProps, routeProps } from "./appCardProps";

export { mailListProps, pullRequestProps, rideOptionsProps, routeProps };

export const RideOptions = defineComponent({
  name: "RideOptions",
  description: DESCRIPTIONS.RideOptions,
  props: rideOptionsProps,
  component: RideOptionsCard,
});
export const MailList = defineComponent({
  name: "MailList",
  description: DESCRIPTIONS.MailList,
  props: mailListProps,
  component: MailListCard,
});
export const Route = defineComponent({
  name: "Route",
  description: DESCRIPTIONS.Route,
  props: routeProps,
  component: RouteCard,
});
export const PullRequest = defineComponent({
  name: "PullRequest",
  description: DESCRIPTIONS.PullRequest,
  props: pullRequestProps,
  component: PullRequestCard,
});

export const appCardSchemas = {
  RideOptions: (value: unknown) => rideOptionsProps.safeParse(value),
  MailList: (value: unknown) => mailListProps.safeParse(value),
  Route: (value: unknown) => routeProps.safeParse(value),
  PullRequest: (value: unknown) => pullRequestProps.safeParse(value),
};
