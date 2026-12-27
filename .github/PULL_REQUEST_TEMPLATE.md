## Summary
Brief description of the change and linked issue.

## Type of Change
- [ ] Bug fix
- [ ] Security fix / hardening
- [ ] Feature
- [ ] Documentation
- [ ] Refactor / chore

## Security & Compatibility Checklist
- [ ] No secrets, tokens, or `.env` files committed
- [ ] Server-side authorization and input validation preserved
- [ ] No unintended breaking changes to REST API or MCP tool contracts
- [ ] Tests clean up any synthetic DB/Redis state in `finally` blocks

## Verification
List the exact commands executed and their results:
- `npm run typecheck`:
- `npm run build`:
- `npm test`:
- `npx eslint <changed files>`:
- `npm audit`:
- `git diff --check`:

## Limitations / Unverified Items
Note anything not verified locally (e.g., live Gemini API, external staging).
