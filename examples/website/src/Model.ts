/**
 * The model the server hosts: the works and the views they feed. It is apart
 * from `Domain.ts` because a browser needs only the aggregate to decide a
 * command, and `Domain.Model` is several times its size.
 */
import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { WorkAggregate } from "./Domain.ts";

/** How often each work was edited, and whether it is out. */
export class Activity extends Domain.View("Activity", {
  from: [WorkAggregate],
  key: WorkAggregate,
  state: Schema.Struct({ edits: Schema.Int, isPublished: Schema.Boolean }),
  initial: { edits: 0, isPublished: false },
  evolve: {
    Edited: (activity) => ({ ...activity, edits: activity.edits + 1 }),
    Published: (activity) => ({ ...activity, isPublished: true }),
  },
}) {}

export class Website extends Domain.Model("Website", {
  aggregates: [WorkAggregate],
  views: [Activity],
}) {}
