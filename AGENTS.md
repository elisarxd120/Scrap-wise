# Project AI Development Rules

## Project Safety

- This is an existing project. Do not rebuild it from scratch.
- Do not delete, rename, or restructure files unless explicitly approved.
- Never modify unrelated features.
- Preserve existing functionality and working UI.

## Workflow

- Analyze the relevant files before changing code.
- For complex tasks, create a plan before implementation.
- Ask for approval before destructive changes.
- Make changes in small, logical steps.
- Explain the files modified and why.
- Run tests or checks after modifications.

## Database Safety

- Do not drop, truncate, reset, or delete production data.
- Do not execute destructive SQL.
- Do not change database schemas without presenting the migration plan first.
- Preserve existing relationships, constraints, and data integrity.
- Use migrations where appropriate.
- Never expose database credentials or environment variables.

## Coding Standards

- Follow the existing architecture and naming conventions.
- Reuse existing components and services.
- Avoid unnecessary dependencies.
- Maintain responsive UI and accessibility.
- Validate inputs and handle errors properly.
- Keep authentication and authorization secure.

## Completion Report

After every task, provide:

1. Summary of changes
2. Files modified
3. Database changes, if any
4. Tests/checks performed
5. Known issues or unfinished work
