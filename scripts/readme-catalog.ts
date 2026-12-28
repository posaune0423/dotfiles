// Display names and purposes only. The declarations decide which rows exist.
// Each tuple holds a name, a purpose, and any package IDs that use another name.
const apps: [name: string, purpose: string, ...ids: string[]][] = [
  ["1Password", "Password manager", "AgileBits.1Password"],
  ["1Password CLI", "Read and manage vaults", "AgileBits.1Password.CLI"],
  ["ActivityWatch", "Time tracking", "ActivityWatch.ActivityWatch"],
  ["AppCleaner", "Remove apps and leftovers"],
  ["azooKey", "Japanese input"],
  ["Bitwarden", "Password manager", "Bitwarden.Bitwarden"],
  ["BlackHole 2ch", "Route system audio", "blackhole-2ch"],
  ["Blender", "3D modeling and animation", "BlenderFoundation.Blender"],
  ["ChatGPT", "AI assistant", "OpenAI.ChatGPT"],
  ["Claude", "AI assistant", "Anthropic.Claude"],
  ["Cursor", "AI code editor", "Grok Build", "grok-build", "grok-build-app", "Anysphere.Cursor"],
  ["Dia", "Web browser", "thebrowsercompany-dia"],
  ["Discord", "Voice and text chat", "Discord.Discord"],
  ["Docker Desktop", "Run containers", "docker-desktop"],
  ["draw.io", "Diagrams", "drawio", "JGraph.Draw"],
  ["Figma", "Interface design", "Figma.Figma"],
  ["Firefox", "Web browser", "Mozilla.Firefox"],
  ["Ghostty", "Terminal emulator", "ghostty-bin"],
  ["Git", "Version control", "Git.Git"],
  ["Google Chrome", "Web browser", "google-chrome", "Google.Chrome"],
  ["Granola", "Meeting notes"],
  ["Karabiner-Elements", "Remap keys"],
  ["Keynote", "Presentations"],
  ["LINE", "Messaging and calls"],
  ["Logi Options+", "Configure Logitech devices", "logi-options+"],
  ["MonitorControl", "Set display brightness"],
  ["NordVPN", "VPN", "NordSecurity.NordVPN"],
  ["Notion", "Notes and projects", "Notion.Notion"],
  ["Numbers", "Spreadsheets"],
  ["Numbers Creator Studio", "Spreadsheet templates"],
  ["Obsidian", "Markdown notes", "Obsidian.Obsidian"],
  ["OBS Studio", "Record and stream video", "obs", "OBSProject.OBSStudio"],
  ["Orca", "Manage agent workspaces", "stablyai/orca/orca"],
  ["Pages", "Word processing"],
  ["Raycast", "App and command launcher"],
  ["Signal", "Private messaging", "OpenWhisperSystems.Signal"],
  ["Slack", "Team messaging", "SlackTechnologies.Slack"],
  ["Spark Desktop", "Email client", "readdle-spark", "Readdle.Spark"],
  ["Tailscale", "Private networking", "Tailscale.Tailscale"],
  ["Telegram", "Messaging and calls", "Telegram.TelegramDesktop"],
  ["Windows Terminal", "Terminal emulator", "Microsoft.WindowsTerminal", "windows-terminal"],
  ["Xcode", "Build Apple apps"],
  ["Zoom", "Video meetings", "Zoom.Zoom", "zoom.us"],
];

const appById = new Map<string, { name: string; purpose: string }>();
for (const [name, purpose, ...ids] of apps) {
  const app = { name, purpose };
  for (const id of [name, ...ids]) {
    const key = id.toLowerCase();
    const previous = appById.get(key);
    if (previous && previous !== app) throw new Error(`README inventory has a conflicting app alias ${id}`);
    appById.set(key, app);
  }
}

// Login-only apps can use their declared name and share the startup action.
export function appName(id: string) {
  return appById.get(id.toLowerCase())?.name ?? id;
}

export function findApp(id: string) {
  const app = appById.get(id.toLowerCase());
  if (app && !app.purpose.trim()) throw new Error(`README inventory missing an app purpose for ${id}`);
  return app;
}

export function appDetails(id: string) {
  const app = findApp(id);
  if (!app) throw new Error(`README inventory missing an app purpose for ${id}`);
  return app;
}

const tools: Record<string, string> = {
  "1password-cli": "Read and manage vaults",
  "7zz": "Create and extract archives",
  act: "Run GitHub Actions locally",
  "aiand-cli": "Access AI & web services",
  "android-tools": "Debug Android devices",
  "antigravity-cli": "Google AI coding agent",
  apm: "Manage agent packages",
  atuin: "Search shell history",
  awscli2: "Manage AWS resources",
  bash: "Shell and scripting",
  bat: "Read files with highlighting",
  biome: "Format and lint web code",
  bottom: "Monitor system resources",
  buf: "Lint and build Protobuf schemas",
  bun: "JavaScript runtime and package manager",
  cf: "Manage Cloudflare resources",
  choose: "Select fields from text",
  chromedriver: "Automate Chrome with WebDriver",
  "cmark-gfm": "Render GitHub Markdown",
  cloudflared: "Run Cloudflare tunnels",
  cmake: "Configure native builds",
  "colima-local": "[Run Colima with local configuration](docs/colima.md)",
  colima: "Run container engines",
  comma: "Run a Nix tool on demand",
  ctx7: "Look up library documentation",
  curl: "Transfer data over HTTP",
  delta: "Highlight Git diffs",
  deno: "JavaScript and TypeScript runtime",
  difftastic: "Compare code by syntax",
  direnv: "Load per-directory environment variables",
  "docker-client": "Control Docker engines",
  dotenvx: "Load environment files",
  duckdb: "Query local data with SQL",
  "dune-cli": "Query blockchain data",
  dust: "Inspect disk usage",
  eza: "List files and directories",
  fd: "Find files",
  ffmpeg: "Convert audio and video",
  fish: "Interactive shell",
  fzf: "Pick text with fuzzy search",
  gh: "Work with GitHub",
  ghq: "Organize Git clones",
  git: "Version control",
  "git-filter-repo": "Rewrite Git history",
  "git-lfs": "Store large files in Git",
  gitleaks: "Scan for leaked secrets",
  go: "Go compiler and tools",
  "google-cloud-sdk": "Manage Google Cloud",
  gping: "Plot network latency",
  "higgsfield-cli": "Generate images and video",
  hub: "Open and manage GitHub repos",
  hyperfine: "Benchmark commands",
  imagemagick: "Convert and edit images",
  jdk27: "Java compiler and runtime",
  jq: "Query and transform JSON",
  krunkit: "Run lightweight Linux VMs",
  just: "Run project recipes",
  kotlin: "Kotlin compiler",
  lazygit: "Terminal Git interface",
  lefthook: "Manage Git hooks",
  less: "Page through text",
  mise: "Select project tool versions",
  neovim: "Terminal text editor",
  ngrok: "Expose local services",
  nodejs_26: "Node.js runtime",
  ntn: "Work with Notion",
  opencli: "Access web apps from the terminal",
  peco: "Filter and pick text",
  pkgconf: "Find native library build flags",
  "playwright-cli": "Automate browsers",
  pnpm_10: "JavaScript package manager",
  "poppler-utils": "Inspect and convert PDFs",
  portless: "Name and proxy local dev servers",
  "postgresql-client": "Connect to and back up databases",
  postgresql_17: "PostgreSQL server",
  procs: "List processes",
  protobuf: "Compile Protocol Buffers",
  pscale: "Manage PlanetScale databases",
  "python3 + pip": "Python runtime and installer",
  python315: "Python 3.15 runtime",
  "quicknode-cli": "Manage blockchain RPC endpoints",
  railway: "Deploy to Railway",
  resvg: "Render SVG images",
  ripgrep: "Search file contents",
  ruby_4_0: "Ruby runtime",
  rustup: "Install Rust toolchains",
  sd: "Find and replace text",
  sheldon: "Manage shell plugins",
  shellcheck: "Lint shell scripts",
  shfmt: "Format shell scripts",
  "ssm-session-manager-plugin": "Open AWS Systems Manager sessions",
  starship: "Shell prompt",
  stylua: "Format Lua code",
  substreams: "Stream blockchain data",
  taplo: "Format and lint TOML",
  tealdeer: "Show command examples",
  terraform: "Provision infrastructure",
  tesseract: "Recognize text in images",
  tig: "Browse Git history",
  tmux: "Manage terminal sessions",
  tokei: "Count lines of code",
  tor: "Route traffic over Tor",
  tree: "Show directory trees",
  tsx: "Run TypeScript",
  turbo: "Run monorepo tasks",
  usage: "Describe command interfaces",
  "uutils-coreutils": "Core file and text commands",
  uv: "Manage Python projects and packages",
  viu: "View images in a terminal",
  watchexec: "Run commands when files change",
  wrangler: "Build and deploy Cloudflare Workers",
  yazi: "Terminal file manager",
  zellij: "Manage terminal workspaces",
  zoxide: "Jump to frequently used directories",
  zsh: "Shell and scripting",
};

export function toolPurpose(name: string) {
  const purpose = Object.hasOwn(tools, name) ? tools[name] : undefined;
  if (!purpose?.trim()) throw new Error(`README inventory missing a tool purpose for ${name}`);
  return purpose;
}
