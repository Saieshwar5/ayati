# Ayati

Ayati is a local visual AI agent. A narrow control rail keeps the selected
space's connected HTML, CSS, and JavaScript WebBundle in focus. Chat opens as a
temporary floating composer, Spaces opens an expandable history drawer, and
New creates an untitled space without asking for a name.

The model has one tool: `shell(command, purpose)`. Every command runs inside a
fresh Bubblewrap sandbox. The agent can edit only a draft of the selected
WebBundle. Space creation and selection remain trusted user operations.

## Product model

```text
User creates or selects a space from the trusted rail
              │
              ▼
Trusted host prepares one WebBundle draft
              │
              ▼
Agent edits /workspace/bundle with one shell tool
              │
              ▼
Host validates and publishes an immutable revision
              │
              ▼
Browser swaps the validated revision into view
```

The rules are deliberately small:

- The user creates and selects spaces through trusted host controls.
- New spaces receive a temporary untitled name; Ayati updates their display
  title and summary from the first meaningful direction.
- The agent never creates or switches spaces.
- One space is one lightweight WebBundle.
- The agent updates the current view for the same focus and adds a connected
  view for a distinct step.
- Useful existing views remain reachable through working links or controls.
- A completed run atomically saves one validated revision of the selected
  bundle.

`LocalSession` is an internal runtime controller, not a user-facing product
concept. It owns the active run, cancellation, current space/revision, latest
interaction, and WebSocket subscribers.

## Space bundle

Durable spaces live under `surface/spaces/`:

```text
surface/spaces/go-learning/
├── surface.json
├── index.html
├── styles.css
├── app.js
├── assets/
└── data/
```

`surface.json` contains a short `title` and may contain a `summary`. Every
publication requires matching `ayati-space-title` metadata in `index.html`.
The host uses that metadata to finalize a new Space's durable directory name
once while keeping its internal ID stable. A bundle may contain multiple HTML
files, but one entry page with connected hash-based views is the
simplest default. The trusted surface server can serve nested files inside a
validated revision and injects the narrow Ayati bridge into every HTML page.

Every physical HTML document except the root `index.html` must own a visible,
deterministic route to a previous HTML page in the same bundle:

```html
<a data-ayati-navigation="previous" href="../index.html">← Previous</a>
```

The target must exist, must differ from the current page, and cannot escape the
Space or use an external URL. This remains reliable when a page is loaded or
refreshed directly, unlike `history.back()`.

## Agent workspace

The model sees only:

```text
/workspace/
├── bundle/       writable draft of the user-selected space
└── scratch/      intermediate files for the current request

/tmp/             fresh files for one shell command
/run/ayati/bin/ayati-surface
```

The host copies only the active durable space into `/workspace/bundle`. Other
spaces are not exposed. Files outside `bundle` are not publishable.

## Publishing

The trusted CLI is available inside the sandbox:

```sh
ayati-surface publish /workspace/bundle --phase working
ayati-surface publish /workspace/bundle --phase final
```

A working publication is an optional validated preview. A final publication is
required to complete the request and is atomically saved to the selected space.
The CLI cannot choose a space; the trusted host supplies that authority.

Every accepted publication is copied into an immutable revision. The browser
loads a revision in a hidden iframe and waits for `window.Ayati.ready()` or the
automatic ready signal. Only then does it replace the visible frame. Invalid or
failing revisions leave the previous view visible.

## Interaction bridge

Generated pages have no Node.js, filesystem, shell, provider, or network
authority. The injected bridge currently exposes:

```js
window.Ayati.onActivity(listener)
window.Ayati.emitInteraction(action, target)
window.Ayati.ready()
```

Local interactions such as tabs, filters, expandable content, and view routing
should happen directly in the bundle. Semantic interactions can be sent to the
trusted host as bounded context for the next direction.

Every physical HTML document must contain a contextual button that opens the
floating composer without sending a message:

```html
<button
  type="button"
  data-ayati-action="chat.open"
  data-ayati-id="more-thoughts"
  data-ayati-context="The user wants to share another thought"
  data-ayati-placeholder="Share your thought…"
>
  Do you have another thought?
</button>
```

The trusted bridge handles the click. Only text the user subsequently submits
becomes a direction and starts an agent run.

Every page must also offer at least one agent-chosen next step:

```html
<button
  type="button"
  data-ayati-action="agent.request"
  data-ayati-id="fractions-practice"
  data-ayati-request="Create an interactive three-question fractions exercise."
  data-ayati-context="The user completed the fractions introduction."
>
  Practice with 3 questions
</button>
```

A trusted user click records the bounded request as a direction and starts the
normal agent run. Direct scripted calls to `window.Ayati.emitInteraction` cannot
invoke `agent.request`, stale revisions are rejected, and concurrent clicks are
subject to the normal run-busy guard. Working and final publications are
rejected if `index.html` lacks matching title metadata, a non-index HTML page
lacks a valid Previous route, or any HTML document lacks complete Chat and
next-step triggers.

## Internal evidence

The controller keeps a private append-only journal at
`.ayati/sessions/local.jsonl`. It records exact directions, bounded shell
evidence, publications, interactions, and terminal outcomes. It is an internal
recovery and verification record; the current WebBundle remains the durable
topic context supplied to the agent.

## Security boundary

Bubblewrap unshares user, PID, IPC, UTS, cgroup, and network namespaces; drops
all capabilities; clears the environment; mounts system tools read-only; and
exposes only the prepared workspace plus the bounded presentation outbox. The
provider key is never available inside the sandbox or browser.

The host accepts a permanent publication only from the exact sandbox path
`/workspace/bundle`. It resolves files canonically, rejects symbolic links and
escapes, limits file counts and bytes, checks JavaScript syntax, and commits the
exact validated revision.

## Run

Requirements: Linux, `/usr/bin/bwrap`, `/bin/bash`, Node.js 22+, and a Fireworks
model with tool calling.

```sh
npm install
export FIREWORKS_API_KEY="your-key"
export FIREWORKS_MODEL="accounts/fireworks/models/your-model"
npm run dev
```

Open `http://127.0.0.1:3000`. Use the left rail to open the floating Chat input,
create an untitled space, or expand the Spaces and direction-history drawer.
Ctrl+C stops the host, surface server, and runtime controller.

For a second isolated local instance:

```sh
AYATI_WEB_PORT=3100 AYATI_SURFACE_PORT=5273 AYATI_DAEMON_PORT=8887 npm run dev
```

## Verify

```sh
npm run typecheck
npm test
npm run build:web
```

The one-request diagnostic harness remains available:

```sh
npm run build
node dist/src/cli.js run < examples/request.json
```
