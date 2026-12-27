# Blender MCP

BlenderとMCPクライアントを閉じ、cloneで`just setup-blender-mcp`を実行します。登録済みの設定を移す場合は、先に`just setup-blender-mcp migrate --dry-run`で変更予定を確認します。

セットアップ後に使うクライアントを起動します。

```sh
codex --profile dotfiles-blender
claude --mcp-config "${CLAUDE_CONFIG_DIR:-$HOME/.claude}/.dotfiles-mcp/blender.json"
```
