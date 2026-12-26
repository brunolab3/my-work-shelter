# Security

## First of all: use it at your own risk

work-shelter is an experimental proposal published **as is, without warranty of any kind** (see
[`LICENSE`](LICENSE)). Nobody reviews or certifies its security, there is no commitment to maintain it or fix anything
within any timeframe, and what this document describes are the precautions the code **tries** to take, not promises.

The game drives agents that run commands on your Mac with your permissions, stores credentials for your services and
opens browsers with your sessions. If you install, use, modify or distribute it, **you are responsible for whatever
happens (to your machine, your data, your accounts or your organisation's)**. Review the code before using it with
anything you care about.

## Reporting a problem

There is no reporting channel: like the rest of the project, issues, pull requests and security advisories are not
read (see "No pull requests or issues" in the [README](README.md)). If you find something, fix it in your fork and, if
you think it's useful, tell people wherever you like.

## Precautions the code takes

It is designed as a local application for a single person on their Mac:

- **Read-only outwards**, with one exception list. The only external writes are: Linear, from a Planning room
  conversation with the official MCP; git push, pull and fetch from the git client, only with the Overseer's button
  (and a session's own `git push`, which goes through the permission dialog; to main, master or the remote's default branch of any repo but the game's own it is denied, `server/pushGate.ts`; a session's
  `gh pr merge` is always denied: merging a PR is the Overseer's, in GitHub, `mergeGate` in `server/sessions.ts`); a session's own
  post on a PR (`gh pr review`, `gh pr comment`, `gh api` writes to a PR's reviews or comments, GraphQL mutations), which
  always asks the Overseer first, in every permission mode (`reviewGate` in `server/sessions.ts`; the Review room's
  sessions draft reviews, never publish them by themselves; the game itself only reads, plus `git fetch` of the PRs to
  review); a PR AI review's drafted review, which the game posts itself (`POST repos/{repo}/pulls/{n}/reviews` with the
  Overseer's GitHub) only after the Overseer's OK naming its exact list of comments, with only those (`post_review` in
  `server/prAiReview.ts`; while that draft is pending, the conversation's other posts are refused); a Jira status
  transition, when the Overseer drags a card on the Jira board and confirms it in the game, or clicks «Move to done» in a
  verified task's pre-flight (only one of the transitions Jira's workflow offers for that issue, re-checked before the
  single `POST /rest/api/3/issue/{key}/transitions`; no session tool can do it); and the Slack remote control below, which sends approval requests (secrets masked) and
  conversation labels, never what's said.

- **Compare reviewers** (`server/compareReview.ts`), started only by the Overseer's «🔍 Review» on a compare page, are
  Claude Code sessions on the player's own account (no API key) in a detached worktree of their own: no game tools but
  `report_findings`, which writes into the page's sidecar, nothing asked (`dontAsk`, `canUseTool` denies), no edits,
  and Bash limited to git's read commands by a hook (`reviewerBash` in `server/sessions.ts`). They write nothing outwards.
  A PR's AI review (`server/prAiReview.ts`, the Review board's «🔍 AI review») reviews the same way, read-only, in a
  worktree of that PR (`git fetch` of `pull/<n>/head` with the Overseer's credentials). Only after the Overseer sends it
  their notes is its conversation resumed without those limits to draft the GitHub review, and posting it still goes
  through `reviewGate`.

- **The game server** listens on `127.0.0.1:3778`, rejects other `Host` headers (against DNS rebinding) and, on the
  WebSocket, requires the game's `Origin` and a random secret generated at every start. The secret is not passed to
  Claude Code sessions, terminals or processes the game launches (git, `gh`, Chrome).
- **Helper machines** (`server/helpers.ts`, `server/helperMode.ts`, `server/seatLink.ts`, `server/seatPairing.ts`,
  `server/linkFrames.ts`; plan `plans/2026-12-26-shared-shelter-seats.md`): **each seat is the same person's (or each
  person's own) Claude login; the game never copies, sends or shares Claude credentials between seats.** Whether a
  personal laptop may hold an employer's repos is the Overseer's decision, not the game's. The master opens a second
  listener on port 3780 **only while Esc › Helpers lists a helper** (none by default). It is the only thing the game
  exposes beyond `127.0.0.1`, and only TLS 1.3 with each seat's 256-bit pre-shared key gets through it: a socket that
  can't finish the handshake (no key, a wrong one, an unknown seat) never has a byte read as a frame, handshakes are
  dropped after 10 s, and «Remove» deletes the key at once. The key proves both ends to each other (a helper never
  talks to a «master» that doesn't hold it), and ECDHE on top of it gives forward secrecy. Both ends keep the key with
  the other secrets (a PSK can't be kept as a hash): the macOS keychain or DPAPI, accounts `seats.<id>` on the master
  and `seat.<id>` on the worker, never in `DATOS/helpers/helpers.json` or `DATOS/helper.json` (a key found there from
  before is moved and removed); `SHELTER_SEAT_PSK` is removed from the environment before anything is launched. Pairing by takeover
  (`server/seatPairing.ts`): the master asks the worker's pairing listener (open only while «Let another shelter
  connect» is on); both run X25519 and show a 6-digit code derived from both public keys and nonces, so a relay in the
  middle shows a different code on each screen; nothing is kept until the worker's Overseer accepts, and the key itself
  never crosses the network. «Let another shelter connect» is off by default and turns itself off after 10 minutes or
  once a takeover is accepted (`server/seatConnect.ts`); while on, the pairing listener (TCP 3779) and a discovery
  beacon (UDP 3779, answering a probe with the shelter's name and port only) are open on every interface, and a request
  blocks every screen of that shelter until its Overseer answers. A shelter with helpers can't be taken over, and a
  worker can't open it. Accepted, the seat's key goes into the keychain and the rest into `DATOS/helper.json`, written
  fresh at 0600; «Stop working for it», from either screen, deletes both on both sides. Over SSH instead of the local
  network: the worker's public key, pasted on its card, gives the line for the master's `authorized_keys`
  (`shared/authorizedKeys.ts`: `restrict,port-forwarding,command="/usr/bin/false"` (`exit 1` on Windows),
  `permitlisten="127.0.0.1:1"`, `permitopen` only to the seat link, the comment `work-shelter-seat:<id>`): no command
  runs, a local forward only to the seat link, no remote forward (OpenSSH rejects a key with `permitlisten="none"`, so
  the only listen allowed is port 1, privileged on macOS, a loopback nobody connects to on Windows). On a Windows
  master whose account is an administrator, sshd reads only `%ProgramData%\ssh\administrators_authorized_keys`, so the
  card gives what to paste in an elevated PowerShell (the line, and the file's ACL reset to Administrators and SYSTEM);
  the game never runs elevated. Checked against a real sshd by `scripts/qa-authorized-keys.mjs`. **The master's game port is never forwarded**: a
  worker's screen is its own page (its own boot token), relayed to the master over the seat link (`server/seatRelay.ts`),
  so nothing local on the worker reaches the master's page; the master tags each relayed client with its seat and
  refuses it what would open something on the master's screen (a file, Reveal, an app, a terminal). Frames are newline JSON of at most 64 KB,
  rate-limited per type (never the numbered ones, which must not be lost), unknown types dropped. **What crosses**:
  the conversations' text, state and questions, the Overseer's answers and messages, and the room tools' calls (run
  on the master with the same checks as a local conversation's). Attachments, files and transcripts don't. A worker
  is a full shelter and runs every gate of a local conversation (push gate, folder trust, permissions asked of the Overseer) and its work
  comes back through GitHub with its own `git`/`gh` credentials. **The shared state** (`server/seatBackup.ts`, `server/seatDocs.ts`): while joined, the master's documents (the shelter without folders, the scheduled list, plans, task colours, verifications) are copied to each worker only over the seat link and kept there in `DATOS/seat-backup/` (0600); a split worker's journal (`DATOS/seat-journal.json`, 0600) goes back the same way and nowhere else. **Copies of conversations** (`server/seatCopies.ts`): a transcript holds everything its conversation read (code, anything a tool printed, production reads), and with copies on every seat keeps one of every conversation of the shelter. They travel only inside the seat link (never the relayed page, a notice or GitHub), one way from the seat running the conversation, and are stored in `DATOS/seat-copies/` (folders 0700, files 0600; names checked, no `..`, no absolute paths, never written through a symlink), installed only by an explicit «Continue here»; a conversation's work goes with it as a git bundle of what isn't on origin, its uncommitted changes included (untracked files by the repo's ignores, so `.env`-style ignored files never travel; any over 10 MB is left out), verified with `git bundle verify` and fetched only into `refs/shelter-copies/*` (deleted afterwards) when it is continued; 50 MB per conversation, 2 GB per seat, deleted 14 days after the conversation closed, when its seat is removed (on the master) or leaves (on the worker). **Seats must be the same person's own Claude login, or machines equally trusted with everything those conversations read**; the per-seat switch (Esc › Helpers) turns copies off on a computer that shouldn't hold them and erases what it held. **Split mode** (`server/seatSplit.ts`): while joined
  the master sends its workers a roster of its own conversations (title, state, room, task, the last 600 characters of
  their last words), kept on the worker in `DATOS/seat-cache.json` (0600) to show while split. «Continue here» starts a
  new conversation from that summary on this computer, with its files from this computer's worktree or origin: no
  transcript or credential moves.
- **Files**: the explorer, the git client and attachments work inside the rooms' folders.
- **The Mac's pages and images in the game** (`/pagina/<key>/…`, `server/localPages.ts`): a linked HTML or
  Markdown page is served behind a random key for its folder, an image (linked, or embedded as a thumbnail in a reply)
  behind a key for that file only; never outside them (links resolved), with a `sandbox` CSP and no connections. The
  keys aren't the game's secret: any local process that learns one can read that folder or image.
  A Markdown page's images of the Mac outside its folder (`/Users/…`, `~/…`, `../`) each get a key for that image only
  (only image files, resolved), and its remote images are never fetched (no `https` in `img-src`, so no tracking pixel
  learns a page was opened): they show as a link that opens in the browser. «Export HTML» (and the dwellers'
  `export_page_html`) only writes `<name>.html` next to the `.md`, its local images inside.
  On Windows a link is a drive path (`C:\…`, `C:/…`, `file:///C:/…`), never a network one (UNC `\\server\share`,
  `file://server/…`: opening it would make Windows reach that server and offer it your sign-in), a device path or an
  alternate data stream (`a.exe:b.html`), also after links and junctions are resolved; outside the game it opens with no
  shell (each program started by its path with its arguments): File Explorer for folders and to show a file, the default
  app only for pages, images and PDFs, and Cursor or VS Code by their `.exe` (else Notepad) for text (`server/open.ts`;
  paths always quoted and passed verbatim, since File Explorer splits an unquoted one at its commas).
- **Windows**: the server's 0600 on `DATOS/token` means nothing there, so `shelter.ps1` cuts the data
  folder's inherited permissions and leaves it to the user and SYSTEM (`icacls`), and warns when the game's folder is
  outside the user's profile (folders under `C:\` are writable by other accounts by default). The portable Node it may
  download goes to `%LOCALAPPDATA%` and runs only if it matches the official SHA-256 sum. The terminal host's named
  pipe, which any local account can list, has a random name, new for each host and kept in `DATOS/terminal-pipe`
  (`server/terminals.ts`), so nobody can create it first and receive the terminals' environment. What macOS does with
  `ps -E`, `lsof`, `security`, `trash` and `sips`, Windows does from Windows PowerShell by its path (never cmd.exe),
  the script in `-EncodedCommand` and its data (secrets, paths) through stdin, never argv (`server/windowsPowerShell.ts`).
  Its process snapshot reads, for the user's own processes, the command line, working folder and only the
  conversation's mark from each environment (`server/windowsProcesses.ts`); an orphan is a process whose parent is
  gone or started after it, since Windows reuses PIDs.
- **Stopping processes** (`server/processReaper.ts`, `server/sessionProcesses.ts`): besides a conversation closed by
  the Overseer and the chip's Stop, the game stops on its own only processes that carry a dweller conversation's mark
  in their environment (`WORK_SHELTER_CONVERSATION`, set on each dweller's `claude` and inherited by what it runs) and
  are either reparented to PID 1 (test runs and builds after a minute, anything else after its conversation has had no
  `claude` for an hour) or working inside a worktree being removed. Never a `claude`, the game, or anything without
  the mark (the Overseer's terminals and apps); it says in a notice what it stopped. Over the memory threshold it only
  asks.
- **Commands**: launched with `execFile`/`spawn`, with separate arguments. The git the game runs on its own (each
  room's status, every 20 s) ignores `core.fsmonitor` from the repo's local config, and diffs run without `textconv`
  or an external diff.
- **Claude in Chrome** (`shared/chrome.ts`): a session drives your real Chrome only when you turn it on for that
  conversation, never in the Command Bridge or the leisure rooms. Every Chrome tool goes through the permission dialog,
  and Claude Code asks per site (the «always» there allows that site for that conversation only). A hook denies, in
  every permission mode and over those per-site allowances, any Chrome call that isn't about localhost or one of the
  room's «Staging hosts» (room panel, `chromeGate` in `server/sessions.ts`): one whose URL (a navigation, also inside a
  batch, or a URL written in a script or typed text) is elsewhere, and one that acts on or reads a tab whose page, as
  the extension last reported it after a call, is elsewhere or was never reported (`chromeTabsSeen`). So a click, a
  form or a redirect that leaves for production stops at the next call on that tab, and scripts only run on tabs known
  to be on an allowed host. In auto and «skip permissions» modes the extension skips its own checks, so that hook is
  what keeps production out. A room's «Production hosts» (empty unless you type them) are read-only, and only in a
  conversation whose «Production reads» you turn on in its capabilities menu (off again at every launch): there
  `navigate` may open them by URL, and on a tab there only reading tools pass (the page's text and tree, `find`,
  screenshots, zoom, scroll, console and network reads); clicks, typing, forms, scripts, uploads and any tool not on
  that list are denied, and a production URL in a script or typed text is denied too.
- **Sessions' permissions**: shown as literal text (the command or the diff, with invisible characters made visible)
  and you resolve them.
- **Folder trust**: if a repo ships Claude Code project config (`.claude/` with settings, hooks, rules, commands or
  agents, `.mcp.json`, `CLAUDE.md`), the game asks before loading it, unless you already accepted that folder in
  Claude Code or in the game. This includes repos the repos root adds as rooms automatically.
- **Cloning from GitHub** (Main Gate): the repo list is a read with the GitHub integration's token or `gh` session;
  the clone is plain `git clone` with your own git credentials (no prompts, ssh in batch mode) into a new folder
  inside the repos root. A cloned repo is foreign: its folder is a trust boundary, so its Claude Code config is asked
  about even when a folder above it (the repos root, say) is trusted.
- **Electron**: `contextIsolation`, no `nodeIntegration`, the main window confined to its origin and the internal
  browsers (`<webview>`) in their own session, `https` only and no preload, each confined to the domain it opened
  with and never opening windows of its own (login popups load inside). The «Web» browser, which shows any https site
  a reply links when you choose «Open in the game», is one of them, sandboxed the same way, in a separate session
  (`persist:web`, apart from the work sites' logins) with no permission but writing the clipboard.
- **Secrets**: in the macOS keychain or, on Windows, encrypted with DPAPI for the user's account (`DATOS/secrets/*.dpapi`,
  `server/integrations/keychain.ts`), never in the repo or in plain text; integrations ask for read-only permissions.
  The borrowed sessions of `gh` (`gh auth token`) and `gws` (`gws auth export --unmasked`, for Google) are read when
  needed and never stored; their access tokens live in memory only.
- **Slack in the career ladder's Friday digest** (`server/workLog.ts`): the Planning digest's session reads your
  Slack through your own Slack connector (claude.ai), read only, for award candidates (thanks or recognition mentioning
  you that week); the game holds no Slack token, and without a connector in that session the Slack awards are skipped.
  A candidate keeps only the award, the message's date, its permalink and a one-line reason the session writes, never
  the message's text (`proposeMedal` rejects anything else as evidence), and only counts once you accept it.
- **Remote Control in place** (`sessions.phone` in `server/sessions.ts`): only when you turn it on for a
  conversation, its live Claude Code process is reachable from claude.ai/code and the Claude phone app on your own
  account, until you turn it off or the conversation closes. It is not a new writer: turns sent from there run in the
  same process, under the same permission mode, Pending and hooks (`mergeGate`, `pushGate`, `reviewGate`, own worktree). A request
  can be answered there instead of in the game. Anyone signed in to your Claude account can reach it while it is on.
- **Slack remote control** (optional, with your own app; `server/remoteBot.ts` and `server/slackBot.ts`): over Socket
  Mode (no open ports: the server opens the connection to Slack), with only `chat:write` and `im:history` and the
  `message.im` event. It sends approval requests exactly as the dialog shows them, in plain-text blocks (invisible
  characters made visible, token-shaped secrets masked, anything that doesn't fit whole can't be approved) with yes/no,
  never "always", and the phone notification carries only who's asking, never the command; each button is only
  valid while that request is pending, and once answered the message is stripped of its content. It never sends what's
  said. It only obeys the workspace, the direct message and the person you pair with a one-time code (10 minutes; five
  failed attempts expire it). It's a different app from the Slack notices one, which stays read-only. Risks: Slack is
  not end-to-end encrypted and keeps messages under the workspace's rules (in a company's, its admins and retention
  reach them: ask first); anyone with your unlocked phone and Slack can approve. If you lose the tokens, revoke them
  at api.slack.com/apps: with them those messages can be read and your taps received elsewhere, but not one of yours
  faked towards the shelter.

## Known risks

What it **doesn't** cover, by design or because nobody has solved it:

- **A helper machine trusts its master, and the master its helpers**: the master's Overseer makes the helper's Claude
  Code run things on that computer, with its account (within the helper's own permission gates, which the Overseer
  answers from the master). Anyone who controls the master, or holds a seat's key, can do the same. A worker's own
  pages show the master's shelter with full interaction (that is the point), so anyone at the worker's screen, or a
  process there that reads its boot token, acts on the master as its Overseer does, short of opening things on the
  master's screen: treat a worker's user account as you treat the master's. The 6-digit code is only as good as the
  Overseer's comparing it: accepting a takeover without comparing lets a relay on the local network in.

- **Sessions are Claude Code with your permissions** (a dweller is only their picture in the game): whatever you approve runs on your Mac. The "edit without asking"
  and "skip permissions" modes do exactly that.
- **Claude in Chrome acts in your real browser, signed in as you**: a session with it on can read and do whatever your
  sign-ins allow on the hosts it may open. The production hook knows a tab's page from what the extension reports
  after each call, and that is the page Chrome has finished loading: a navigation still in flight (a click on a link
  or a form whose server hasn't answered yet) only shows in a later result. Until then one call can act on the page
  it lands on, and so can the rest of a `browser_batch` after a click inside it. A page an allowed host sends requests
  from (a script's `fetch`, a form) can also reach other hosts without the tab leaving. Keep it off unless you are
  watching, and list only real staging hosts. **Production reads use that same signed-in session**: whatever your
  account sees on a production host (customers' or partners' personal data, tokens in a page or in network and console
  reads) can be read into the conversation, and from there into Anthropic's API, the transcript and anything the
  session writes. A `navigate` is a GET, and a site that changes things on GET (a logout link, a one-click action) can
  still be triggered. List as production only hosts where that is acceptable, and turn reads on only while needed.
- **Outside folders**: the trust question only covers Claude Code configuration. A foreign folder can bring other
  things that run when touched, such as filters or hooks in its `.git/config`, or tasks your editor opens. Don't link
  as a room a folder you don't trust, and keep only repos you trust directly inside the repos root: each one becomes a
  room automatically.
- **The Command Bridge** works on the game's own code, and that code runs on restart or when the app opens (including
  `npm ci` if `package-lock.json` changes). Approving edits there amounts to approving that they run.
- **Installing with `curl … | bash`** runs `install.sh` as it is on GitHub at that moment and, afterwards, the code of
  the repo it downloads. Read it first if you like, or clone the repo and use `./shelter instalar-app`.
- **The installed app** (`/Applications/work-shelter-public.app`) loads the code from the game's folder
  (`~/.work-shelter-public` with the installer, or the folder you installed it from): whoever can write to that folder
  can change what the app does. Running the installer again fetches and runs the latest in the repo.
- **Development mode** (`npm run dev`): Vite serves the game folder's files to any local process, and among them is
  `.data/token`, the secret that controls the shelter (terminals included). Use it only on a machine where you trust
  everything running and, if you like, with `SHELTER_DATOS` pointing outside the repo.
- **The Spotify Chrome and the Google sign-in Chrome** are driven through their debugging protocol, open on a
  `127.0.0.1` port while they run. Another process or user on the same Mac could connect and reach those sessions.
- **The internal browsers** are confined to each site's domain, but third-party sign-ins (Microsoft, Google, Okta,
  Auth0…) and their redirects can lead to pages that aren't the site's, with no address bar in view.
- **Other processes of your user** can read the keychain secrets without warning: they're stored with
  `/usr/bin/security`, so the item's trusted app is `security` itself (accepted to avoid native dependencies; that's
  why integrations ask for minimal, read-only permissions). The same on Windows: any process of the user's account can
  ask DPAPI to decrypt them.
- **The Linear key**, if you save it, goes into the environment of the Planning room's sessions, whose MCP can write to
  Linear (see `docs/integrations-usage.md`).
- **Other macOS accounts** on the same machine haven't been considered thoroughly: if you share the Mac, assume they
  may reach more than they should.
