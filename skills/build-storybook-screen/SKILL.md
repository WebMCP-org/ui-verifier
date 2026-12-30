---
name: build-storybook-screen
description: Bring a real product screen into Storybook or grow a design system from the screen a team is building. Use for connecting the screen to the app and shaping the first live review. For routine story syntax or setup, use the project's Storybook guidance.
---

# Build the screen people will use

Find the action to review and the implementation, sketch or brief the team trusts. For a planning request, describe the approach without changing the project.

Check the owning workspace, styles, components and stories. Reuse its renderer and package manager. If Storybook setup is in scope, follow the [installed version's guidance](https://storybook.js.org/docs/ai/skills) or [framework instructions](https://storybook.js.org/docs/get-started/install). In an empty project, resolve the intended platform and first interaction before choosing dependencies. Use the brief when it settles both.

## Share the implementation

- With an existing app, trace one action from the route to the component and back to its effect. Start from that implementation, including the layout and providers that affect the action.
- With a new product, develop the screen in an ordinary module the story and future app can both import. Keep story setup, examples and test code out of that module. State whether an app consumer already exists.
- With a design system, start from its public exports, tokens and accessibility conventions. Without one, use the actual screen to identify the first useful shared decisions. For instance, two fields may share a label, error message and focus behavior while their domain validation stays local. Keep one-off decisions in the feature.
- Keep writes local to the example. Reuse project fixtures or simulate the missing external dependency at the point the screen uses it. Say which behavior remains unexercised.

## Get a decision

Offer a live link or a reproducible local preview. Trace the imported module in the story and the app before claiming that they share it. Show the main interaction and the state most likely to change a decision, such as a rejected edit. Identify the shared source and the part that remains open for review. Use existing approvals where they apply.

Keep the first iteration fast. Once the outcome is agreed, capture what should change, what should survive, and the focused replay that will show both. Prefer extending an existing story when it already represents that state.
