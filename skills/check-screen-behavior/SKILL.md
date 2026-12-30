---
name: check-screen-behavior
description: Turn an agreed UI behavior into a reproducible Storybook check. Use to choose evidence for a user journey, expose a false pass or calibrate a check before handing off a repair.
---

# Check what happened after an action

Find the approved story, product requirement or existing behavior that defines success. If two plausible outcomes differ, show the choice in the preview. Keep unresolved decisions visible. A request for review alone does not authorize changes.

## Choose an observation

Describe the starting state, user action and expected effect in the team's words. Include what must remain intact when it matters. Reuse the existing story, play step or browser check. Observe the effect independently of the code that chose it.

- **Selection.** Select invoice 1043. Compare the intended target with the ID recorded by the actual submit callback. Reading the selected label twice misses stale handlers. A callback record establishes what crossed that boundary. Claims about a request or a server write need their own evidence.
- **Composition.** Check each required part and its owner while the state is active. Confirm a loading state from the fixture's outstanding request, then check that one indicator appears in the right region. Repeat after release. A final scan can miss a temporary duplicate. Check visibility and focus separately.
- **Ordering.** If two reads should progress independently, hold one reply in a fixture the project controls. Observe whether the other operation starts and whether its result becomes usable before release. Release pending work on cleanup. A timeout alone cannot identify the cause.
- **Return visit.** Open A, B and A again with distinct response values. Deliver the newest reply first. Check the heading and visible details after each older reply or cancellation. Agree on whether cached data belongs on screen during a new request.
- **Keyboard activation.** Press a real key. When a control changes meaning, check where focus lands and count the effects of a held key. For example, an immediate response can turn Stop into a form submitter while the click is still in progress. Check both a fast response and a delayed one where the user has already moved elsewhere.
- **Continuity.** Make a background change visible, then check the user's draft, focus or selection. If a performance claim matters, measure the affected region under comparable conditions. A render count by itself says little about what the user experienced.

Keep application-specific selectors, fixtures and timing decisions with the product. If UI Verifier is present, check its installed guide. Versions with [screen steps](https://github.com/WebMCP-org/ui-verifier/blob/main/docs/screens.md) can record observations during play. Use the project's compatible browser runner for stories that require a service worker or external HTTP. The standalone runner blocks both. Confirm the intended fixture responded.

## Show the check can distinguish outcomes

After alignment, replay the intended case, another allowed outcome when applicable, and a plausible failure against the same expectation using local fixtures. Prefer an existing isolated example. Keep deliberately broken cases separate from normal passing stories. Check the reason for failure. A crashed preview proves nothing about the expected effect.

Report the story, steps, expected and observed values, what was simulated and how to replay it. Mark missing required evidence as unknown. A zero exit code alone does not tell you whether the requested check ran.
