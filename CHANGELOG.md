# buefy-mcp Changelog

## [0.1.0](https://github.com/buefy/buefy-mcp/compare/v0.0.1...v0.1.0)

### Breaking changes

- Require Node.js 22 or later.
- `buefy_get_component` and `buefy_search` return an MCP tool error (`isError`) for empty, unknown or ambiguous names instead of a plain-text message. Tool names and argument names are unchanged.
- Props tables have a `Values` column (allowed values such as sizes and colors), so they have five columns instead of four.

### Features

- Bundle the Buefy 3.1.0 documentation (was 3.0.7). It adds `BBadge` and `BTree`, the allowed values of every prop, and real sub-component names (`BDropdownItem`, `BTabItem`, `BTableColumn`, ...) instead of `BItem`, `BList` and `BButton` headings.
- Add `buefy_get_examples`: lists the examples shown in the Buefy docs for a component and returns the source of one, verbatim.
- Add `buefy_get_version`: reports the server version and the Buefy version, source commit and SHA-256 checksums of the bundled docs.
- `buefy_get_component` accepts an optional `sections` argument (`props`, `events`, `slots`, `methods`) to return only part of a large component such as `BTable`.
- Look up sub-components directly (`BTableColumn`), and accept kebab-case and tag names (`b-table-column`, `<b-tab-item>`).
- Add tool titles, read-only annotations and server instructions.

### Fixes

- Fix the stylesheet path in the installation instructions (`buefy/dist/css/buefy.css`).
- Keep `|` in union types such as `Date | null`; rows containing them were split into extra columns.
- Keep API entries named `type`, `default`, `props` and the like, which were mistaken for table headers and dropped.
- Rank an exact component name above partial matches in search and lookup, and order results deterministically.

### Chores

- Migrate to the MCP TypeScript SDK v2 (`@modelcontextprotocol/server`) and Zod 4. The server still serves clients using protocol versions 2024-11-05 through 2025-11-25, and also supports 2026-07-28. The runtime dependency tree is 91 packages smaller.
- Add `data/meta.json` with the source tag, commit and checksums of the bundled docs. `npm run update-data -- --ref <tag|sha>` downloads by commit SHA, validates the docs and keeps the current files if anything fails.
- Add a weekly workflow that opens a pull request when a new Buefy release is available.
- Add tests (`node:test`) for the parser, tools, data updates, the MCP protocol over stdio and the packed npm tarball, run on Linux, Windows and macOS with Node.js 22, 24 and 26.
- Publish to npm with trusted publishing (OIDC) and provenance, and add `server.json` for the official MCP Registry.
- Add contribution guidelines, issue and pull request templates, Dependabot and CodeQL.

## [0.0.1](https://github.com/buefy/buefy-mcp/releases/tag/v0.0.1)

- First release: `buefy_list_components`, `buefy_get_component`, `buefy_search` and `buefy_get_installation` over stdio, with the Buefy 3.0.7 docs.
