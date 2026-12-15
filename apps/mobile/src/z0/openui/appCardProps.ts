import { z } from "zod/v4";
import { APP_CARD_LIMITS as LIMITS } from "@t3tools/z0-openui/openui-app-cards";

const text = z.string().max(LIMITS.text);
const name = z.string().min(1).max(LIMITS.text);
const minutes = z.number().finite().min(0).max(LIMITS.minutes);
const latitude = z.number().finite().min(-90).max(90);
const longitude = z.number().finite().min(-180).max(180);
const seconds = z
  .number()
  .finite()
  .min(0)
  .max(LIMITS.minutes * 60);

export const rideOptionsProps = z.object({
  app: z.enum(["uber", "lyft"]),
  pickup: name,
  dropoff: name,
  options: z
    .array(
      z.object({
        name,
        minutes,
        price: z.string().min(1).max(LIMITS.price),
        seats: z.number().int().min(1).max(20),
        arrival: text.optional(),
      }),
    )
    .min(1)
    .max(LIMITS.rideOptions),
});
export const mailListProps = z.object({
  query: text,
  messages: z
    .array(
      z.object({
        from: name,
        subject: text,
        snippet: z.string().max(LIMITS.snippet),
        time: text,
        unread: z.boolean(),
        attachment: text.optional(),
      }),
    )
    .max(LIMITS.messages),
});
export const routeProps = z.object({
  origin: name,
  destination: name,
  mode: z.enum(["drive", "walk", "transit", "bike"]),
  minutes,
  distance: text,
  steps: z.array(name).max(LIMITS.steps),
  // nullish: the positional OpenUI DSL passes null for skipped optional args.
  via: text.nullish(),
  path: z
    .array(z.tuple([latitude, longitude]))
    .min(2)
    .max(LIMITS.pathPoints)
    .nullish(),
  map: z
    .object({
      image: z.url({ protocol: /^https?$/ }).max(LIMITS.url),
      bounds: z.tuple([latitude, longitude, latitude, longitude]),
    })
    .nullish(),
  /** Step shown first (0-based); clamped to the step list. Defaults to 0. */
  initialStep: z.number().int().min(0).max(LIMITS.steps).nullish(),
});
export const pullRequestProps = z.object({
  number: z.number().int().min(1),
  title: name,
  state: z.enum(["open", "conflict", "ready", "merged", "closed"]),
  head: name,
  base: name,
  checks: z
    .array(
      z.object({
        name,
        status: z.enum(["pass", "fail", "running", "skip"]),
        detail: text,
        started: seconds.optional(),
        seconds: seconds.optional(),
      }),
    )
    .max(LIMITS.checks),
  conflicts: z.number().int().min(0).max(10_000),
  commits: z
    .array(
      z.object({
        title: name,
        sha: z.string().min(4).max(12),
        author: name,
        age: text,
        lane: z.enum(["base", "head", "side"]),
        branch: text.optional(),
        conflict: z.boolean().optional(),
      }),
    )
    .max(LIMITS.commits)
    .optional(),
});
