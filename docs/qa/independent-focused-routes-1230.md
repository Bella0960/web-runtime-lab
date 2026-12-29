# 2026-12-30: independent QA scope and timing evidence

Diagnostic only. This branch neither publishes nor changes a release gate. Keep all five excluded entries on the formal full path until their conditions below are met.

## Measured existing full run

Product source #693 `96213fcc929b4a159214a6f1d2b5dc1b4e17d948`; controller 52561569213/job162629942485. Gate 49 1,111.903s. All 539 reported FILE identities resolved to unique tracked paths: total 2,222.057 worker-seconds, 167 files over 1s consume 2,186.483s (98.4%); remaining 372 total 35.574s. File timing inventory did not include the .cjs item in this run; do not treat it as a complete identity inventory. Total #49 wall near half the observed task sum leaves less than two worker-seconds unassigned on this measurement. Pure reordering at the same parallelism will not recover minutes. This is file wall-time occupancy, not host CPU utilization.

| Suite | Combined worker seconds |
|---|---:|
| Built-in voice | 126.978 |
| Global fonts | 105.016 |
| Live space | 89.998 |
| Desktop dock | 61.874 |
| Couple memory | 56.890 |
| Foreign voice | 51.931 |

Discard experiment `bae3788ace38a873a0be1735207f46698d89ba4b`; no release. Same snapshot and runner, identical metrics/geometry/account assertions: Chromium 44.262→44.090s, WebKit 57.140→58.595s. Run 52574416274/job162674668222. Removing an extra HTTP document transfer does not justify changing the common fixture. Real synthesis/playback timing and real glyph rendering remain mandatory.

## Current-page regression fixtures (3 test files, no app visual changes)

Candidate `qa/five-focused-route-proof-1230` @ `9399f3986d001180307a69287aedef5e58242bf4`, parent chain on #693. First independent proof 52572787632/job162668975929: R21 8/12s, date keyboard 3/25s, voice/video calls 25/26s (Chromium/WebKit). Next 52573936378/job162672983214: takeout 3/8s, workbench/theme 4/7s. These are focused tests, not deployment times or physical-device runs.

Full ordinary pre-upload rehearsal, 52574543025/job162675102079: **takeout 142.135s including checkout** on cold runner; install 2.201, four smoke suites 0.277, build 28.199, PWA 0.452, Chromium provision 20.899, takeout 2.321, wallet 4.000, bubble 71.273, desktop navigation 1.333 and geometry 4.715s. The workbench and studio suites also passed in 12.924 and 3.273s in the same run after prerequisites; not a separately timed cold end-to-end publication. No publication, credentials, origin check or independent background regression here.

**Negative result must not be hidden:** that complete multi-surface diagnostic ended failed because the canonical R21 detail voice became visible before a durable write and vanished on immediate reload. Do not restore the 3 date/call shortcuts by adding sleeps, weakening assertions, or citing only their earlier green run. Separate app repair `integration/voice-note-durable-1230` @ `b4000aafa48cf0e75202d2d0426e2d2bdb92423b` passed exact red/green proof 52576024504/job162680298808 on Chromium and WebKit: old code showed 1/stored 0/reload 0 on both; fix held the form pending, persisted exactly once before visible, preserved a failed draft for retry, and did not cross accounts. Both engines then passed two repeated real R21 entry scenarios. This is not yet shipped; keep the independent app repair separate from #694. Keep all full gates for its first release.

## Exact evidence bindings

- `chat/date/date.html`: `tests/date-viewport-keyboard.browser.mjs` @ `ddbb560504a49f3a1663989ff0a47e6a25938a59`; `tests/chat-r21-detail.browser.mjs` @ `7406ef0c504344a3d268848577059657ca2d726d`
- `chat/call/voice-call.html`: `tests/r21-call-persona.browser.mjs` @ `083114a4f65d8c675564b58cd10a9102a3576325`; `tests/chat-r21-detail.browser.mjs` @ `7406ef0c504344a3d268848577059657ca2d726d`
- `chat/call/video-call.html`: `tests/r21-call-persona.browser.mjs` @ `083114a4f65d8c675564b58cd10a9102a3576325`; `tests/chat-r21-detail.browser.mjs` @ `7406ef0c504344a3d268848577059657ca2d726d`
- `wallet/takeout.html`: `tests/takeout-add-button.browser.mjs` @ `de9b4a430d7e2f2c7070bc1819edc6aa7efa3946`; `tests/wallet-transaction.browser.mjs` @ `ac743e6a517e566aacff13ebc41e6d5ef022947a`; `tests/chat-reply-bubbles-browser.mjs` @ `bbdff46856b83fbf9aea426044c7cd6608167661`
- `theme-studio/workbench.html`: `tests/beauty-workbench-shell.browser.mjs` @ `ea0d2957ca5f8d5ac543359aab50588f9dd683c2`; `tests/theme-studio-browser.mjs` @ `cc8a5bdbc603807a5a7421e7ecc8d7d28052fca3`

## Integration conditions (proposal, not active configuration)

1. The three test migrations must reach the canonical live base through a full protected release, not through a scoped request. No existing production UI should change for test migration. Approve the exact final candidate head after integration and repeat changed tests.
2. For each revived route require the tested path and *all* dependent tests to be tracked regular files with trusted expected blobs on both live base and proposed head. Also verify the reviewed runner, policy, reporter and relevant fixture helpers; if the evidence source or helper changes, use full validation and requalify. A missing/mismatched digest, rename, addition/deletion, symlink, unknown path, or any change in a runtime/permission/storage/controller must not become eligible via this exception.
3. A qualifying path is not a qualifying diff: retain the exact local visual/text grammar, bounded batch size, module/test union, ancestry, signed candidate, canonical ownership and background-regression guards. Routing code, inline JS, user data writes, privacy, auth, release scripts and fixture edits remain full validation. Do not claim a 1–5 minute release based only on a no-deploy diagnostic.
4. Do not restore date/call entries before the independent voice durability repair passes a controlled held-writer case, fixed duration validation, failure + retry, immediate refresh, account isolation and repeated dual-engine runs, and the fix is really live. Takeout/shop must still run all business and desktop checks. Studio must exercise opt-in and a synthetic image on the real account-bound R34 surface.
5. Keep the scoped publication's existing post-upload gates and credential-free full regression; pending, failed, unavailable or interrupted evidence must conservatively require full validation. Rollback is return of the relevant route(s) to the full path. No change in required assertions, no drops in test inventory, no use of mock receipts.

## Gate 38 follow-up (isolated)

#694 attempt 1 job162666459655: dependency-start marker at 853ms, 180s timeout, retry returns nonzero approximately 1s after its 3s backoff. No observed browser download marker. This does **not** prove an upstream CDN failure, incomplete dpkg transaction or stale cache. Do not delete OS or browser locks. #23 adds bounded observations but does not change install behavior. Candidate product `bec4c8411786d7020b1896e8c4c79b2bb48ddaa7` separates mandatory pinned OS dependency and browser commands, caps both under one 365s budget, retries at most once total, avoids rerunning apt after it succeeded, checks OS package state read-only before dependency retry, and cleans only its own temp folder. No shared cache restore. Standalone gate38/39/40 cold diagnostic 52577203682 is not a release. Optional controller observer `1cab313e9ae5cb5aead758ccf74e99e0f3d55723` accepts only fixed phase/attempt/reason plus bounded numeric time; handles text markers split across chunks; does not select scope, approve, or deploy.

## Final verified integration handoff, 2026-12-30

**All independent branches; none of these changes is a formal publication, owner approval or authorization to change production.** No user data, paid provider, release lock or deployment credentials were used in these proofs.

| Repository | Candidate (exact SHA) | Changed paths | Verified | Current disposition |
|---|---|---|---|---|
| Product | `b4000aafa48cf0e75202d2d0426e2d2bdb92423b` | `chat/v21/r21.html` (voice-save lifecycle JS only; no CSS or visual template change), `tests/r21-outgoing-voice-durability.browser.test.mjs` | Same real Web Lock on A, independent tab, synthetic scoped accounts A/B. Red: #693 Chromium and WebKit each visible=1/persisted=0/reload=0. Green: 2/2, no sent-looking row until saved, immediate reload one row, rejected write retains form and retries once, old in-flight account does not appear in B. Repeated current detail/voice route 4/4. Run 52576024504, job162680298808. | Genuine user-facing voice bug. Integrate against current actual live base; do not mark online until canonical QA receipt. Does not claim a draft never submitted survives closing the browser. |
| Product | `9399f3986d001180307a69287aedef5e58242bf4` | `tests/chat-r21-detail.browser.mjs`, `tests/takeout-add-button.browser.mjs`, `tests/theme-studio-browser.mjs` | Device emulation on real Chromium/WebKit; revised fixture coverage and substantive failure/repair documented above. | Test-only. First ship with full checks. Do not unblock by pathname alone. Current live-scope policy stays 28 entries until separately reviewed. |
| Product | `bec4c8411786d7020b1896e8c4c79b2bb48ddaa7` | `scripts/qa-install-webkit.mjs`, `tests/qa-webkit-provision-phases.test.mjs` | Isolated 52577203682/job162684426617: 10/10 tests, 0 skipped. Real gate38 13.978s (phase-end elapsed: dependencies 11.529s; browser 13.949s, i.e. roughly 2.420s incremental). Both unchanged real gate39+40 passed. Controlled first browser process failure with fresh cache: deps once, two browser attempts, actual pinned WebKit launched, 7.492s total. | Reliability candidate, not a 14s release target or proof of the past failure cause. No change to 51 gate list, Node discovery or actual browser tests. No shared cache restore or OS lock deletion. |
| Controller | `1cab313e9ae5cb5aead758ccf74e99e0f3d55723` | `scripts/qa-scope.mjs` (telemetry parser only), `tests/webkit-phase-observations.test.mjs` | 52577489022/job162685425027: complete controller build + all 57/57 tests, 0 skipped; strict phase/attempt/reason whitelist, numeric bound, no raw installation strings forwarded. First *diagnostic invocation* omitted building the existing controller bundle; corrected the harness before claiming full pass. | Optional observer. Does **not** change trustedScope entries, request validation, pinning, lock, upload, bypass, or approval. |
| Product, rejected | `bae3788ace38a873a0be1735207f46698d89ba4b` | Test-origin document decoration/one font fixture | 52574416274/job162674668222 no consistent runtime savings despite equivalent functional output. | Do not integrate. |

### Installer bounds and non-goals

- Old Linux command reran both apt and browser after any failure; two attempts with 180s cap each, kill-grace and 3s delay. New Linux path uses **the same installed Playwright CLI** for mandatory `install-deps webkit` and `install webkit`; with one shared retry across phases and total nominal 365s wall budget (including backoff and per-command cleanup grace). Dependency attempt max 270s, browser attempt max 180s, shortened when budget is low. Command success and real downstream browser tests are mandatory; progress signals never count as success.
- A genuine slow, healthy apt can finish past 180s without immediately restarting the whole sequence. On dependency failure, a read-only bounded `dpkg --audit` must report clean before retry. Missing CLI, invalid package state and exhausted budget fail closed. The helper uses a unique temporary *download scratch* directory per browser attempt and cleans only that directory; not the OS package locks, browser cache or other jobs. Standard browser discovery path stays unchanged.
- Actual cold sample and controlled retry verify the mechanisms, not historical causation. First #694 attempt only showed dependency-start, timeout and subsequent nonzero exit. There is no evidence to distinguish a mirror, lock, apt activity, cached binary or a specific network failure retrospectively. No projection from this one cold sample to guaranteed whole-QA performance.
- 2/3/4 same-runner concurrency experiment is a separate root-owned run. Do not integrate a faster numerical result if any assertion, identity/count, cancellation, skip or tolerance changed. This branch does not change concurrency.

### Safe order for the release owner

1. Let the current #694 attempt finish; verify exact uploaded SHA, complete gates and canonical origin before deciding the next base. Do not alter that attempt or reuse its owner signature.
2. If useful, separately review and merge the **observer-only** controller candidate into the then-current control base with its full 57 tests and public guard; include no release request or policy widening. Its absence does not change the install decision.
3. Build the smallest independent next product candidate on the verified live base: prefer the user-visible durable-voice fix; include the 3 unchanged focused fixtures where practical. Consider the #38 helper separately or in the same deliberate full-gate candidate (not a silent change to an already submitted head). Check ancestry, overlapping paths, exact resulting blob identities, original UI, ordinary PR checks, and the documented red/green cases including actual pinned WebKit gates. Obtain the required personal exact approval for **that resulting SHA**; publish through a single full QA run, never directly to production.
4. Only **after** the fix/test blobs are truly on both baseline and candidate, consider a separately reviewed controller eligibility change for existing narrow presentation diffs. Require positive and negative tests for all affected surfaces plus reject conditions above. Until then leave all five on full. Keep measurement labels separate: 142.135s is takeout's non-deploy pre-upload rehearsal, not evidence of a real user-visible 1–5 minute publication. A core 8–15 minute publication is not yet achieved.
