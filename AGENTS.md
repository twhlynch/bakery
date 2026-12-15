- Follow the TypeScript and Prettier configurations.
- Focus on writing readable, maintainable code, not minimizing lines or tokens.
  Avoid dense expressions, nested ternaries, and 'clever' abstractions.
- Always use braces for control-flow bodies (`if`, `else`, `for`, `while`, etc.),
  including guard returns and single-statement loops. Put the body on its own line.
- Reserve ternaries for short, flat choices. Use explicit `if`/`else` branches
  instead of multiline ternaries or branches containing method chains.
- Do not bury transformation pipelines inside conditional expressions. Use a
  named intermediate value, an explicit loop, or a focused extraction helper.
  A straightforward, standalone method chain is fine.
- Separate logical steps with blank lines. Keep related statements together.
- Use short comments to explain non-obvious intent, constraints, timing,
  ownership, or compatibility decisions. Do not narrate what code already says.
- Keep comments accurate as code changes.
- Keep functions focused. Extract named helpers when they clarify distinct
  responsibilities. In particular, separate data extraction, compatibility
  workarounds, hook installation, and restoration rather than putting all of
  them in one large setup function.
- Use descriptive names for callbacks and state, especially around runtime hooks.
  Prefer names such as `originalHandleInput`, `submitHandler`, and `receivedInput`
  over ambiguous names such as `original`, `add`, or `live`.
- Keep extension-specific behavior in `packages/`. Put reusable helpers in
  `lib/` and avoid coupling them to a particular extension.
- Reuse Pi's public APIs and components where practical. Keep runtime hooks
  narrow, explain why they are necessary, and restore them on shutdown.
- Test our behavior and edge cases, not Pi's implementation. Keep fixtures and
  mocks small and checks relevant to the change.
- Run `npm run check` for functional changes. For comments, documentation, or
  whitespace-only changes, check formatting without rerunning functional tests.
- Review the touched code for readability before finishing. Passing Prettier,
  typechecking, and tests does not replace this review; check for compressed
  control flow, deeply indented expressions, vague names, and mixed responsibilities.
- Keep prose concise and specific. Use conventional `feat: ...` commit messages
  if asked to commit. do not commit unless requested.
