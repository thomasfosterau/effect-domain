# @thomasfosterau/effect-domain-alchemy

## 0.3.0

### Patch Changes

- [#146](https://github.com/thomasfosterau/effect-domain/pull/146) [`44e5826`](https://github.com/thomasfosterau/effect-domain/commit/44e5826b780602fba3433bf723731571be1bf8a1) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Use Alchemy Domain's terms where the two libraries mean the same thing. `Aggregate.send` replaces `Aggregate.execute` and returns an `Aggregate.Receipt`, formerly `Executed`; a handler's context is `Aggregate.DecideContext`, formerly `HandlerContext`. The old names still work and are deprecated.

  The experimental `Reaction` module is now `Policy`, with no alias: `Reaction.on` and `Reaction.run` are `Policy.on` and `Policy.run`, `Reaction.dispatch` is `Policy.send`, the `Dispatch` type is `Policy.Send`, and a step's `executed` is its `receipt`.

- Updated dependencies [[`7f08d59`](https://github.com/thomasfosterau/effect-domain/commit/7f08d597acbb259b9d3b25afc6722464ada91906), [`124475d`](https://github.com/thomasfosterau/effect-domain/commit/124475dd84e97efcb3fd27d3d38198d3665d2355), [`44e5826`](https://github.com/thomasfosterau/effect-domain/commit/44e5826b780602fba3433bf723731571be1bf8a1), [`b398872`](https://github.com/thomasfosterau/effect-domain/commit/b3988724f6ac6928a55959072ca9d2ea5e095747), [`012ccd7`](https://github.com/thomasfosterau/effect-domain/commit/012ccd79b4c9a09018e0f936420ec677bb8b9954)]:
  - @thomasfosterau/effect-domain@0.3.0

## 0.2.1

### Patch Changes

- Updated dependencies [[`f5d7e2e`](https://github.com/thomasfosterau/effect-domain/commit/f5d7e2efdb735c313a816e4986d8208ff12ad915), [`b078c6d`](https://github.com/thomasfosterau/effect-domain/commit/b078c6d178c649ea1819c665d8d91f8b3f9f54b0)]:
  - @thomasfosterau/effect-domain@0.2.1

## 0.2.0

### Patch Changes

- Updated dependencies [[`c0751d7`](https://github.com/thomasfosterau/effect-domain/commit/c0751d7b699d15315ead010ba99ce3ffd4bf6bce), [`d5dff5e`](https://github.com/thomasfosterau/effect-domain/commit/d5dff5e248ca1e39bea2e62716f3542ef4ffa3fe), [`2ebeb07`](https://github.com/thomasfosterau/effect-domain/commit/2ebeb0777127efb37dc4cfc1feca2e2745f5cb17), [`74b75c7`](https://github.com/thomasfosterau/effect-domain/commit/74b75c799381f8e9207e4934e255f705b517cc9b), [`365f87f`](https://github.com/thomasfosterau/effect-domain/commit/365f87fc92bed346869f7bae830d8be0ac331731), [`96d810b`](https://github.com/thomasfosterau/effect-domain/commit/96d810bf53457efb1a3b94eaecf3d71b867164e0)]:
  - @thomasfosterau/effect-domain@0.2.0

## 0.1.1

### Patch Changes

- [#103](https://github.com/thomasfosterau/effect-domain/pull/103) [`17d64fa`](https://github.com/thomasfosterau/effect-domain/commit/17d64fa21b6936a1cccd613bce5137ae856e1fc6) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Trigger the first OIDC release of `@thomasfosterau/effect-domain-alchemy` via `release.yml`: the package is public since [#102](https://github.com/thomasfosterau/effect-domain/issues/102), was hand-published as 0.0.0, and its npm trusted publisher is bound to `release.yml` in the `release` environment. The `fixed` group versions `@thomasfosterau/effect-domain` in lockstep.
- Updated dependencies []:
  - @thomasfosterau/effect-domain@0.1.1
