# AGENTS.md

Edit `AGENTS.md` and keep `CLAUDE.md` symlinked to it so both tools read the same instructions.

## Worktree safety

- Check `git status --short --branch`, `git diff`, and `git submodule status` before editing.
  Installed symlinks can make edits to tracked config take effect immediately. Keep unrelated
  changes out of cleanup, resets, formatting, and staging. Before committing, recheck status
  and the staged diff.
- Prefer read-only checks or dry runs. Get explicit authorization before running
  `scripts/restore-dotfile-links.sh` without `--dry-run`, `scripts/macos-network.sh` with `use`, `apply`, or `export-defaults`,
  `scripts/raycast-defaults.sh apply`, or `scripts/macos-defaults.sh apply`.
  Preserve link recovery's backup and dry-run behavior when changing target replacement.
- Get explicit authorization before `just apply`, `just rollback`, `darwin-rebuild switch`,
  or `nix-collect-garbage`. `just build` changes nothing on the Mac. Follow the order in
  `docs/nix-migration.md`: pulling the emptied mise config before activation removes every tool.
- Keep `brew bundle cleanup` out of `just update-homebrew`. It uninstalls packages and resets
  Homebrew's trust store. Use `just pin-homebrew bump <formula>` to change a locked version. It
  upgrades the live install and updates the lock and pin together.
- After changing a declaration shown in the README inventory, run
  `bun scripts/readme-inventory.ts --write` and review the regenerated inventory.
- Follow the submodule's own instructions for edits in `dotagents/`. Initialize missing content with
  `git submodule update --init --recursive`. Commit and review changes in the submodule first.
  Before an intentional pointer bump, run `git -C dotagents status --short --branch`,
  `git submodule status`, and inspect `git diff --submodule=log`. Keep unrelated submodule changes out.

## Shell and app conventions

- Use `fish_add_path --path` to avoid persisting universal `fish_user_paths`. Guard interactive
  startup with `status is-interactive`. Keep `zz_mise_path.fish` last so installer-added paths
  cannot shadow Nix tools or the mise shims in front of them. Preserve Zsh's environment-only, login, and interactive boundaries.
- Add CLI tools to `nix/tools.nix`. Use `nix/packages/` for tools nixpkgs lacks or updates too
  slowly, and move them with `just update`. mise stays as
  the switcher for the Ruby, Node.js, and Python versions that projects pin. Do not remove it or the
  versions in `~/.local/share/mise/installs` that projects pin.
- Follow [the JavaScript and Python policy](docs/js-python-toolchain.md).
  Use one package manager per project. Let mise select pinned pnpm, Bun, and Yarn
  versions. Keep Vite+ in `vp env off` mode and never use `npm i -g`. The policy
  lists PATH checks, shared stores, and cache maintenance.
- Keep `scripts/app-update-check.ts` strict and fail closed. It decides which app updates merge
  without a person, and `dotfiles-apps` applies the same rules on the Mac. Setting the repository
  variables `APP_UPDATES` and `APP_UPDATES_MERGE`, or `stages.appUpdates`, is the owner's decision
  (`docs/app-updates.md`).
- Add Mac apps to `nix/apps.nix`, from nixpkgs first and `nix/packages/apps.json` second. Add an
  entry there with `just update <cask> --team <ID>`, and read the team ID from an app you already
  trust. Use a Brewfile cask only when a read-only copy in `/Applications/Nix Apps` would not do,
  and put it in the group that says why. Use `mas` for App Store apps.
- Seeds in `nix/packages/seeds.json` are placed in `/Applications` once and then update themselves
  (`docs/seed-apps.md`). Keep `scripts/seed-apps.sh` from ever changing an app that is already
  there. Setting `stages.seedApps` is the owner's decision.
- Keep `programs.zsh` and `programs.bash` off in nix-darwin. Their `/etc` files replace the
  inherited PATH and drop the guarded `rm` that Orca gives its agents.
- Do not add a flake input or a binary cache without the owner's approval. A cache key means
  trusting that party's builds.
- Keep `nix/modules/darwin/applications.nix` until nix-darwin stops copying the Nix store's
  timestamps to apps. The build fails and says so when that changes upstream.
- Point scripts and services at `/run/current-system/sw/bin`, never at a versioned path.
- Keep `nix/modules/home/programs/` free of macOS assumptions. Programs that exist only on macOS go in
  `nix/modules/home/darwin/`, and what differs between machines goes in one file in `nix/hosts/`.
  Read the account, home folder, machine name, and clone path from `nix/modules/host.nix`.
  The `shared-home` and `example-mac` checks fail on a hard-coded one.
- Give a package in `nix/packages/` that runs on some systems only its `meta.platforms`. For a
  release binary, add every system the publisher offers to `releases.json`, which sets them. A tool
  that can never run on Linux needs its reason in `nix/linux-tools.nix`, or `nix flake check` fails.
- Keep the NixOS modules safe by default: firewall on, SSH off, no password sign-in over SSH, and no
  default password. Disks and hardware go in the machine's file in `nix/hosts/linux/`.
- `just check-drift` reads the real Mac, so keep it out of CI and out of `check`. Its tests use fake
  command output. Fix a false alarm in `scripts/check-drift/`. List in `nix/unmanaged.toml` only what
  is deliberately not managed, with a reason, and keep private or work-related names in
  `~/.config/dotfiles-private/unmanaged.toml`. A value it cannot read is `not checked`, never no drift.
- After changing a file in `start/`, run `bun scripts/start-files.ts --write`. This updates the
  working-tree dependencies in `start/windows.ps1`. Every download needs a fixed version and a hash.
  README setup commands use `scripts/start-pins.json` and the Git blobs at those commits. After the
  new start files land on main and the matching System job succeeds, run
  `bun scripts/start-files.ts --pin <mac|linux|windows> <System-run-ID>` in a topic branch.
  The Windows pin requires both Windows and WSL jobs to have run and passed. See [pin maintenance](docs/setup-pins.md).
- In `start/windows.winget`, add an app only after you compared its publisher and download host, and
  mark what installs for every user with `elevated`. A setting may only make security stricter.
- Declare links in `nix/modules/home/`. Link recovery reads the same table from a system build.
- Keep secrets, the macOS account name, and private services out of the flake. Every user can read
  the Nix store. Private services go in `~/.config/dotfiles-private/darwin.nix`.
- Only an interactive command a person prefixes with `use-1password` may use 1Password for SSH and Git, and only while
  `~/.config/dotfiles-private/1password.gitconfig` exists. Bots, hooks, and jobs must never contact its
  agent, which can wait for an answer. So put nothing about it in `.gitconfig`, the SSH configuration, or
  shell startup environment variables. When it is unclear who runs, use the plain command. Public keys stay in that file.
- Keep the deliberately fast macOS key repeat in `.config/macos/defaults.conf`. System Settings
  cannot express those values.
- Put login app names in `nix/login-apps.nix` and keep `stages.loginApps` opt-in. Disable the
  corresponding existing login items before enabling it (`docs/login-apps.md`).
- For Raycast, track only defaults-domain keys and script commands. Keep the encrypted database,
  export archives, and access-token config local.
- Keep private Superwhisper vocabulary in `.config/superwhisper/settings.local.json`. Use
  `scripts/superwhisper-settings.sh build` to write the merged settings. A running app overwrites
  edits from memory. Use `scripts/superwhisper-app.sh` to quit it before writing and relaunch it
  afterward if it was running. Sync modes with `scripts/superwhisper-modes.sh push` or `pull`.
  Keep the app's `modes/` as a real directory so the app can list it.
- Include changes to `.config/karabiner/karabiner.json`, `.config/nvim/{lazy-lock,lazyvim}.json`,
  and `.config/superwhisper/modes/*.json` only for intentional app changes. Review the semantic
  diff and preserve app formatting. Replace Fish completions with output from their owning tools.
- Leave ignored local state untracked, including Fish variables and local completions,
  `.nvimlog`, `.agents/memory/`, and Karabiner backups. Treat local task notes as scratch work.

## Privacy and portability

- Treat tracked files, commits, PRs, and review comments as public. Inspect the full diff before
  staging. Keep credentials, tokens, real SSIDs, non-public account or machine identifiers,
  private repository or client names, private URLs, machine-specific workspace paths, and
  conditional Git identities out of those artifacts and all other public GitHub material.
  Explicitly public, non-sensitive tool metadata is allowed.
  Use `$HOME`, XDG variables, and command lookup for portable paths.
- Use `posaune0423 <posaune0423@users.noreply.github.com>` as both author and committer.
  The GitHub web merge committer `GitHub <noreply@github.com>` is exempt. Use the tracked
  `.gitconfig` for the public `user.email` without a per-repo override. Keep repository-specific
  paths, identities, and `includeIf` rules in `~/.gitconfig.local`.

## Validation

Run `just lint` while you work, and `just check` and `git diff --check` before you commit, from the
repository root. The git hooks (`lefthook.yml`) check staged files at each commit and run `just check`
before a push. They only look. Fix what they report instead of using `--no-verify`. Add a new check
as one line in `scripts/checks.txt`, and to `ci.yml` when nobody may skip it. Use the existing `just` recipes
for ordinary changes. For shell routing, installer, or privacy regressions, add or update an
isolated check under `scripts/`. Use a temporary `HOME` or `ZDOTDIR` and check command
resolution, output, or exit status.

Run the checks that cover the change.

| Area | Commands |
| --- | --- |
| Git configuration and privacy | `sh scripts/verify_gitconfig_privacy.sh` |
| Shell command routing | `fish scripts/verify_fish_tool_routing.fish`, `sh scripts/verify_zsh_tool_routing.sh`, `sh scripts/verify_zsh_cloudsdk_python.sh` |
| Git hooks | `sh scripts/verify_git_hooks.sh` |
| 1Password for SSH and Git | `bun test scripts/1password.test.ts` |
| Fish completions | `sh scripts/verify_fish_completions.sh` |
| Flake, tools, or packages | `just check`, `just build`. A pull request builds only the packages that changed; `system.yml` builds everything after the merge. |
| Linux home, tools, or shells | `bash scripts/verify_linux_home.sh` (Docker, downloads several GB). `system.yml` runs it after the merge and boots NixOS in a VM. |
| Start commands | `bun test scripts/start-files.test.ts`, then `bash scripts/verify_linux_home.sh` for Linux. PR CI runs `scripts/verify_windows_readme.ps1`. `system.yml` tests Windows and WSL setup after merge. `mac-setup.yml` runs only by hand. |
| HTTPS from every shell, on a machine that is set up | `sh scripts/verify_https.sh` |
| Drift check | `bun test scripts/check-drift.test.ts`, then `just check-drift` on the Mac |
| App update check, apply step, or workflow | `bun test scripts/app-update-check.test.ts scripts/app-apply.test.ts`, `sh scripts/verify_app_apply.sh` |
| Seeds or their script | `bun test scripts/nix-bump.test.ts`, `sh scripts/verify_seed_apps.sh`, `nix run '.#dotfiles-seed' -- check <name>` |
| Shell environment, links, or app copies of a built system | `sh scripts/verify_nix_shell_env.sh`, `sh scripts/verify_nix_links.sh`, `sh scripts/verify_nix_apps.sh` |
| Brewfile, lock, or tool inventory | `sh scripts/verify_brewfile.sh`, `sh scripts/verify_brew_lock.sh` |
| Link recovery | `sh scripts/verify_link_recovery.sh`, `sh scripts/verify_nix_links.sh ./result` |
| Network profiles on macOS | `./scripts/macos-network.sh validate --all` |
| Raycast defaults on macOS | `sh scripts/verify_raycast_defaults.sh` |
| macOS defaults | `sh scripts/verify_macos_defaults.sh` |
| macOS login apps | `sh scripts/verify_login_apps.sh` |
| macOS app shortcuts | `bun test scripts/macos-app-shortcuts.test.ts` |
| Superwhisper settings | `sh scripts/verify_superwhisper_settings.sh` |

Check changed behavior directly. Report local checks, CI, and live login-shell or app smoke
tests separately. State when a live check was skipped.

## Branches and pull requests

- Branch from `main` using `feat/`, `fix/`, or `chore/` and name the branch for the change.
  Push only topic branches. Scope each PR to one concern and keep submodule work separate unless
  the PR is for a pointer bump.
- Write PR bodies in Japanese with context, changes, user-visible effect, validation, and caveats.
  Preserve CodeRabbit-managed sections when editing a PR. Merge only on explicit request.
