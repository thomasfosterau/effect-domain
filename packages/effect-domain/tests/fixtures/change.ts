import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import { History } from "@thomasfosterau/effect-domain";

/** What a save made without `Aggregate.execute` says about itself. */
export const change: History.Change = {
  action: "update",
  at: DateTime.makeUnsafe(0),
  actor: Option.none(),
  details: History.noDetails,
};
