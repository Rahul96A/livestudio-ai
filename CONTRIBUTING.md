# Contributing to LiveStudio AI

Thanks for your interest in contributing! 🎉

## Getting set up

1. Fork and clone the repo.
2. Follow the [Getting Started](README.md#-getting-started) steps to run the stack locally.
3. Create a feature branch: `git checkout -b feature/my-change`.

## Development workflow

- Keep TypeScript **strict** — no `any` unless truly unavoidable.
- Run the checks before opening a PR:

  ```bash
  pnpm typecheck
  pnpm lint
  pnpm test
  ```

- Follow the existing code style and folder conventions (feature folders, typed boundaries).
- Write tests for new critical logic.
- Keep pull requests focused and describe the change clearly.

## Commit messages

Use clear, conventional-style messages, e.g.:

```
feat(agents): add retry backoff to the reviewer step
fix(web): correct diff revert for renamed files
```

## Reporting issues

Open a GitHub issue with steps to reproduce, expected vs. actual behavior, and your environment.

## Maintainer

- **Rahul** — <rahulanandpara24@gmail.com> — [@Rahul96A](https://github.com/Rahul96A)
