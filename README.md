# buefy-mcp

An [MCP](https://modelcontextprotocol.io) server that gives AI coding assistants the official documentation of [Buefy](https://buefy.org) 3, the Bulma-based UI library for Vue 3: every component's props, events, slots and methods, and the examples from the Buefy docs.

It runs locally, works offline, and answers from documentation bundled with the package, so your assistant uses the Buefy API as documented instead of guessing it.

- **Buefy version:** 3.1.0 (ask the `buefy_get_version` tool for the exact source commit)
- **Covers:** Buefy 3 for Vue 3 only. Buefy for Vue 2 (0.9.x) is not covered.
- **Requires:** Node.js 22 or later

## Quick start

Most MCP clients accept this configuration:

```json
{
  "mcpServers": {
    "buefy": {
      "command": "npx",
      "args": ["-y", "buefy-mcp"]
    }
  }
}
```

To keep results reproducible across a team, pin the version: `"args": ["-y", "buefy-mcp@0.1.0"]`. A new version can bundle newer Buefy docs.

### Claude Code

```sh
claude mcp add buefy -- npx -y buefy-mcp
```

Add `--scope project` to save it in `.mcp.json` at the root of your project and share it with your team.

### Claude Desktop

Add the configuration above to `claude_desktop_config.json` and restart Claude Desktop:

- macOS: `~/Library/Application Support/Claude/claude_desktop_config.json`
- Windows: `%APPDATA%\Claude\claude_desktop_config.json`

### Cursor

Add the configuration above to `.cursor/mcp.json` in your project, or to `~/.cursor/mcp.json` for all projects.

### VS Code

Add the configuration above, with `"type": "stdio"` next to `"command"`, to `.mcp.json` at the root of your workspace. Older VS Code versions read `.vscode/mcp.json` instead, which uses a `servers` key in place of `mcpServers`.

## Tools

| Tool | What it returns |
| --- | --- |
| `buefy_list_components` | Every component and sub-component with a one-line description |
| `buefy_get_component` | Props (with allowed values and defaults), events, slots and methods of a component. Accepts `button`, `b-button` or `BButton`, and sub-components such as `BTableColumn`. Optional `sections` returns only some tables. |
| `buefy_search` | Components matching a query, ranked, with the matching API entries |
| `buefy_get_examples` | The examples shown in the Buefy docs for a component: a list, or the full source of one |
| `buefy_get_installation` | Installation and setup: npm install, plugin registration, stylesheet import |
| `buefy_get_version` | Server version, bundled Buefy version, source commit and checksums |

All tools are read-only and only read the bundled documentation.

## Example prompts

- "Build a sortable, paginated table of users with Buefy. Check the BTable API first."
- "Which Buefy component should I use for picking a date range, and which props do I need?"
- "Show me the Buefy example for a file upload with drag and drop."
- "Why does my `<b-field>` not show the error message? Check the BField props."

## Documentation versions

Each release of buefy-mcp bundles the docs of one Buefy release. They are generated in the [Buefy repository](https://github.com/buefy/buefy) from the same source as [buefy.org](https://buefy.org/documentation), and `data/meta.json` records the Buefy tag, commit and SHA-256 checksums. A weekly job proposes an update when Buefy publishes a new release. See the [changelog](CHANGELOG.md) for what each version contains.

## Troubleshooting

- **The server does not start.** Run `npx -y buefy-mcp` in a terminal. It should wait silently for input (press Ctrl+C to stop). If it prints an error, check `node -v` is 22 or later.
- **Windows: `spawn npx ENOENT` or the server never connects.** Some clients cannot start `npx` directly on Windows. Use `"command": "cmd"` with `"args": ["/c", "npx", "-y", "buefy-mcp"]`.
- **The assistant uses outdated props.** Ask it to call `buefy_get_version`. If it reports an older version than you expect, pin the version in your configuration (`buefy-mcp@0.1.0`), since `npx` can reuse a cached copy.
- **Inspect the tools yourself:** `npx @modelcontextprotocol/inspector npx -y buefy-mcp`.

## Privacy and security

- The server makes no network requests and sends no telemetry. It needs no API key or account.
- It communicates only with the MCP client that started it, over stdin and stdout.
- Packages are published from GitHub Actions with npm [provenance](https://docs.npmjs.com/generating-provenance-statements); check them with `npm audit signatures`.
- Report vulnerabilities privately as described in the [Buefy security policy](https://github.com/buefy/.github/security/policy).

## Contributing

Bug reports and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md) for development, testing and how the docs are updated. Problems with a Buefy component itself belong in [buefy/buefy](https://github.com/buefy/buefy/issues).

## Links

- [Buefy documentation](https://buefy.org/documentation)
- [Buefy on GitHub](https://github.com/buefy/buefy)
- [Model Context Protocol](https://modelcontextprotocol.io)

## License

[MIT](LICENSE)
