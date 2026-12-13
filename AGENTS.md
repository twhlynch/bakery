- Follow the TypeScript and Prettier configurations.
- Focus on writing readable, maintainable code, not minimizing lines or tokens.
  Avoid dense expressions, nested ternaries, and 'clever' abstractions.
- Separate logical steps with blank lines. Keep related statements together.
- Use short comments to explain non-obvious intent, constraints, timing,
  ownership, or compatibility decisions. Do not narrate what code already says.
- Keep comments accurate as code changes.
- Keep functions focused. Extract named helpers when they clarify distinct
  responsibilities.
- Keep extension-specific behavior in `packages/`. Put reusable helpers in
  `lib/` and avoid coupling them to a particular extension.
- Reuse Pi's public APIs and components where practical. Keep runtime hooks
  narrow, explain why they are necessary, and restore them on shutdown.
- Test our behavior and edge cases, not Pi's implementation. Keep fixtures and
  mocks small and checks relevant to the change.
- Run `npm run check` for functional changes. For comments, documentation, or
  whitespace-only changes, check formatting without rerunning functional tests.
- Keep prose concise and specific. Use conventional `feat: ...` commit messages
  if asked to commit. do not commit unless requested.
