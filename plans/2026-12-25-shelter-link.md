# One master shelter, helper machines: dwellers on several computers, one shelter

Status: rewritten on 2026-12-25 to the Overseer's team design. It replaces the first proposal (two peer shelters with
claims between them). Waiting for the Overseer's approval before any code.

## Goal

- **The master** is the game server on the MS-01, which is always on. It is the only shelter: every window shows it,
  the Ideapad's included. It holds the rooms, the conversations' list, the Overseer's decisions and the assignment.
- **Helpers** are other computers (the Ideapad, later more). Each one runs Claude Code with **its own machine's
  account**. No keys or tokens of any account travel between machines.
- **The helper calls the master over SSH on Tailscale.** Nothing is open to the internet. A laptop can sleep and come
  back, and it reconnects by itself.
- A task stays on the machine where it started, because its conversation and its copy are there. Its work comes back
  through GitHub (branch, PR).

## Phases

1. **Keep working with no window open.** Done on `windows` (225348b): the `workWithoutWindow` setting, Options › «With
   no game window open» › «keep working». The MS-01 needs it to be an always-on master.
2. **One helper with conversation and permissions** (this plan's first build, below). The Overseer chooses the machine
   when starting a conversation. The work comes back through GitHub.
3. **Automatic assignment and the remote disk** (later, outlined at the end).

## Phase 2 design

### Transport: the helper dials the master over SSH

- The master's server keeps listening on `127.0.0.1` only (3778, Host, Origin and token checks unchanged). For the
  helpers it adds a second listener, `127.0.0.1:3780`, also local only. Nothing new listens on a network interface.
- The helper opens `ssh -N -L 3780:127.0.0.1:3780 -L 3778:127.0.0.1:3778 <master>` to the master's Tailscale address,
  then connects through the tunnel. Authentication is the helper's SSH key in the master's `authorized_keys`,
  restricted to those forwards (`restrict,port-forwarding,permitopen="127.0.0.1:3780",permitopen="127.0.0.1:3778"`).
  The game starts `ssh` with `execFile`, keeps it alive, and reconnects with backoff after sleep or a network cut.
- The MS-01 runs Windows, so the SSH server is Windows' own OpenSSH Server, reached on the Tailscale IP. Tailscale SSH
  only serves Linux and macOS.
- **Allow-list of helpers.** In the master, «Add a helper» issues a per-helper token, shown once. The helper sends it
  in its `hello`; the master keeps only a hash, and «Remove» revokes it at once. Any other local process on the MS-01
  that reaches 3780 without a valid token is dropped. This reuses the pairing idea, now as an allow-list.
- **Frames** reuse the first build's: newline-delimited JSON of at most 64 KB, per-type rate limit, unknown types
  dropped, pings every 10 s, reconnect with backoff. They now run over the tunnelled TCP socket, with no TLS of their
  own: SSH encrypts and authenticates.
- **The UI on the helper machine** is the master's: its window opens `http://127.0.0.1:3778` through the same tunnel,
  so the master's Origin check passes unchanged. The helper's own game doesn't serve a UI on 3778 while in helper mode.
  How the window gets the master's per-start token is open question 1.

### The helper: the game server in helper mode

- The same code, started with `SHELTER_MODE=helper` (and the master's address): no web UI, no integrations, no rooms
  of its own. It reuses `server/sessions.ts` as it is, so every gate stays on: the push gate, no worktrees of its own,
  folder trust, the process reaper.
- **Rooms are matched by GitHub repo** (`owner/name`), because the folder differs on each machine. The helper scans its
  repos root, reads each clone's `origin` (as `roomRepo` does), and advertises `{repo, path}` plus its plan usage
  (`server/planLimits.ts`) and free memory. The master maps each room to the helpers that have its repo.

### A conversation on a helper

- Starting a conversation (and the hologram's «New conversation»), the Overseer picks where: «MS-01» (the default) or a
  connected helper that has the room's repo. Phase 2 has no automatic choice.
- The master registers a **remote session**: a proxy in its session list, drawn like any other, with a mark naming the
  machine («💻 Ideapad», the first build's ⛓ mark reshaped). Start, send, answer, interrupt, permission-mode changes
  and close go to the helper as frames. Entries, partial text, state, pending permissions and questions come back.
- **Permissions and questions** wait on the helper (its `canUseTool`) and show in the master's UI, where the Overseer
  answers as always. The answer goes back as a frame.
- **Room messages and MCP tools.** A helper conversation's `send_to_room`, `schedule_message` and the other game tools
  run in the helper and are forwarded to the master, which routes them as today. A message to a helper conversation
  goes to it through the link, or is held on the master while that helper is away.
- **Work returns through GitHub.** The task's worktree is created on the helper (the game's naming, so the task key is
  there). The dweller pushes its branch and opens the PR from the helper, through the helper's push gate and with the
  helper's own `gh` or git credentials. The master sees the PR as it sees any.

### Network cuts and the «never twice» rule

- **The master is the only authority**, so the first build's peer claims, Lamport clocks and conflicts are not needed.
  The master records each task's placement (`repo + key → machine`) when the task starts, and never moves it.
- During a cut the helper keeps working. A permission request just waits. Frames to the master queue on the helper
  (entries by sequence number), and on reconnect it resends what the master hasn't seen.
- **While a helper is away, the master never reassigns its tasks.** Starting a task placed there from the master is
  refused with «it is on Ideapad, which is away», and messages to it are held until the helper returns.

### Quota

The helpers' Claude apps (desktop, phone) on the same account spend the same quota, and the master doesn't see them.
A setting per machine reserves a share for them («Keep 20 % for the apps», default 20 %). The master shows each
machine's usage next to its name. Phase 2 only shows it; phase 3 assigns by it.

### What you see

- **Top bar:** a light per helper (connected / away), its quota, and how many conversations it runs. The first build's
  link light, reshaped.
- **Esc › «Helpers»:** add a helper (token, and the `ssh` line to paste on it), remove one, each machine's repos,
  quota and reserve. The first build's «Linked shelters» panel, reshaped.
- **The helper machine:** Options › «This machine is a helper of…» (the master's Tailscale address, the SSH key, the
  token), then its window is the master's.
- **Conversations and copies:** the machine mark. **Notices:** a helper away for longer than N minutes while holding
  live conversations, and back again.

## What survives from the first build (6 commits on `worktree-shelter-shelter-link--p1ud`, not merged)

| Kept and reshaped | Dropped |
| --- | --- |
| server/shelterLink.ts (first build): frames, 64 KB cap, per-type rate limit, unknown types dropped, pings, reconnect with backoff, the one-link-per-peer rule. They move to a transport-free `server/linkFrames.ts` over any socket. | The TLS listener on the LAN, the self-signed certificate (DER by hand), fingerprint pinning and the six-word code (SSH replaces all of them). |
| The UI: the link light (per helper), the settings panel (now «Helpers»), the ⛓ mark (now the machine mark). | shared/claims.ts (first build), server/claims.ts (first build), the gate in `startWork` (the master is the only authority; a placement table replaces them). |
| The `SECURITY.md` entry, rewritten for SSH over Tailscale (nothing beyond `127.0.0.1`, an allow-list of helpers, the master can make a helper run things). | `room@shelter` addressing and `routeRemote` in `server/roomNotices.ts` (there is one shelter; a remote session is routed like a local one). |
| shared/texts/link.ts (first build): the keys still used, renamed to `helpers.*`. | The peer delivery policy (ask/deliver): helpers run what their own master asks. |
| The QA script's shape: two servers on one computer with separate DATOS folders and ports, here as a master and a helper over `ssh localhost`. | server/linkedShelters.ts (first build) (replaced by `server/helpers.ts` on the master and `server/helperMode.ts` on the helper). |

The branch stays as a reference and is not merged. The phase 2 build starts from `windows` (phase 1 is there) on a new
branch, and brings over the kept pieces.

## Phase 2 work plan

1. `server/linkFrames.ts` (from `shelterLink.ts`) over a plain socket, with tests: framing, caps, rate, reconnect.
2. The master's helper listener (`127.0.0.1:3780`) and the helpers' allow-list (`server/helpers.ts`): add, remove,
   token hash, hello, the repos each helper has. Tests with a helper in-process.
3. Helper mode (`server/helperMode.ts`): start without UI, scan repos by origin, dial through `ssh` (kept alive,
   reconnect), advertise repos, quota and memory.
4. Remote sessions: the proxy in the master's session list, the frames for start, send, entries, state, permissions,
   questions, interrupt, close, and the resend after a cut. Room tools forwarded to the master. Tests with two
   in-process servers.
5. Placement: the task's machine recorded at start; refusals and holding while a helper is away.
6. UI: the machine picker at start, the machine mark, the helpers' light, the «Helpers» panel and the helper's
   Options. Texts in `shared/texts/`.
7. `SECURITY.md`, `docs/map.md` («Helpers»), and a QA script: master and helper on one computer, the helper through
   `ssh localhost` with forwards, a conversation started on the helper, a permission answered in the master, a cut
   (kill the `ssh`) without losing the turn, and the PR branch pushed from the helper (to a throwaway remote).

Apply with «Reiniciar el juego» (server) and «Aplicar los cambios del juego» (client).

## Phase 3 (later)

- **Automatic assignment.** Candidates are machines that are connected, have the room's repo, and have the power for
  the task (free memory over a threshold, below their conversation cap). Among those, the one with the most free quota
  after its reserve. A task stays where it started.
- **Remote disk.** The master's file explorer, diffs and compare pages read a helper's copy through the link
  (read-only, inside that room's folder).

## Open questions for the Overseer

1. **The UI token on the helper.** The master writes a new token at each start (`DATOS/token`). The helper's window
   could fetch it over the same SSH (`ssh master type <DATOS>\token`) whenever it reconnects. Proposed: yes.
2. **SSH server on the MS-01.** Windows' OpenSSH Server, listening only on the Tailscale interface (firewall rule for
   the tailnet only). Proposed: yes. Should the game check this setup, or only document it?
3. **The helper's own game.** While in helper mode it serves no UI. Should the Ideapad still be able to switch back
   to a standalone shelter (for when it's away from the tailnet)? Proposed: yes, a setting, off while it is a helper.
4. **Reserve default** for the Claude apps: 20 % of each window's quota?
