# Ad Obfuscation Implementation Plan

> **For agentic workers:** Use superpowers:executing-plans for implementation and verification-before-completion before delivery.

**Goal:** Obfuscate the committed page-world script and all distributed copies without changing its behavior.

**Architecture:** Generate the committed script from an explicitly supplied private source. Copy it verbatim into each browser build, preserving a reproducible local generation workflow.

**Tech Stack:** Node.js, javascript-obfuscator, esbuild, node:test and node:vm.

**Spec:** ../specs/2026-12-05-ad-obfuscation-design.md

## Global Constraints

- Chrome 111, Firefox 128, Safari 16.4; no dynamic code generation or new permissions.
- Do not commit the readable source or include it in browser packages.
- Preserve existing settings, page-global contracts and fallback behavior.

## Review Focus

- Explicitly disabled preference must leave the page untouched.
- Invalid or inaccessible storage must preserve the existing defaults.
- Existing objects and replacement attempts must retain current semantics.
- Locked page properties must not cause uncaught startup errors.
- Generated helpers must stay local and execute without eval or Function.

## Task 1: Generator and distribution

- [x] Preserve the input in ignored .private/, pin the dependency and add a regeneration command.
- [x] Generate the obfuscated repository file; copy it unchanged in scripts/build.mjs.
- [x] Update README with the regeneration process, limits and manual distribution scope.

## Task 2: Behavioral verification

- [x] Test original source behavior, then run the same tests on the protected file.
- [x] Test each built copy and assert exact copying and absence of source maps/private files.
- [x] Run all unit tests, inspect the diff and obtain an independent code review.
