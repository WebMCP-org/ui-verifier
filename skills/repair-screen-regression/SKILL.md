---
name: repair-screen-regression
description: Repair an approved UI behavior that fails in a reproducible story. Use for focused fixes or bounded unattended work with a known target, including resuming from a prior checkpoint. For a new design decision, return to a live preview.
---

# Repair against an agreed result

Establish the scope, approved behavior and allowed actions from the request and project. A time allowance grants no permission to publish, merge or operate on real accounts.

Inspect the current revision and local edits before using a checkpoint. Preserve teammates’ edits. If they overlap, read the diff and build on it where intent is clear. Isolate conflicts for review. Distinguish results on a clean revision from results including local edits.

## Reproduce the failure

Find the smallest safe story and the focused command or interaction that demonstrates the problem. Use controlled data for actions with side effects. If the requested check never ran, report the missing observation. Restore it in an isolated fixture when in scope, independently of the product fix. For example, verify that a status update arrived before claiming a draft survived it.

Treat agreed expectations, fixtures, policy and visual baselines as review inputs. Keep them independent of the fix. Never weaken a check or update a baseline just to pass. When evidence suggests an expectation is obsolete, describe the discrepancy and leave that decision for review unless it was already resolved. Continue with independent work in scope.

## Repair and replay

Trace the effect from user action through the real implementation. Change the smallest responsible part. Reopen the affected state in the preview. Once the change is ready, replay the focused failure and a nearby valid alternative that a shortcut would break.

For example, if approving invoice 1043 submits 1042, switch back to 1042 and approve it too. A constant response of 1043 would fail that second check. Confirm the expected number of effects in each case.

Use the project's normal verification process. Reserve broader checks for the end when risk warrants them. Separate missing evidence, flaky results and unrelated failures from a product defect.

## Leave a useful checkpoint

For longer work, record the last verified state in the existing work log or handoff. Include the story and revision, what changed, the replay, expected and actual outcomes, and the next unresolved decision. After a rebase or input change, reproduce the affected result.

Finish when the agreed scope is verified, the budget is reached or no authorized action can advance the remaining work. Report any blocked behavior and the smallest decision or observation needed to resume.
