/* Inventory of the DSH HOST capabilities, and where each one lives in the HeyMogul experience.

   The HeyMogul shell is a layer INSIDE the Studio panel. It must never replace, hide or fake the host's own application (plugins, plugin
   market, Automation tasks, workspaces/sessions, More, Settings, permissions). Each capability is therefore classified:

     bridged       the panel can really open it through a public host client service (see `bridge`); if that service is absent in a given
                   runtime the control is disabled with a visible reason, never a dead link
     host-only     it stays in the host's own UI and is reachable there; no public API lets a plugin open it, so the HeyMogul side states
                   exactly where to find it (and the shortcut when the host documents one). It is NOT re-implemented here (that would be a
                   second plugin manager / second settings store)
     studio-native it is Studio's own capability, rendered inside the shell (Workspace Settings, Apps → DSH Delivery)
     config-only   the host exposes it as configuration (overlay rows, environment variables), not as a UI; nothing to bridge

   `probe` is machine-checkable evidence against the INSTALLED host sources (tools/audit-host-capabilities.mjs re-verifies every probe and
   flags host registrations that this inventory does not know about). Pure data; no React, no window. */

export const GROUPS = Object.freeze([
  { id: 'workspaces', label: 'Workspaces & sessions' },
  { id: 'plugins', label: 'Plugins & Plugin Market' },
  { id: 'automation', label: 'Automation tasks' },
  { id: 'more', label: 'More & developer entries' },
  { id: 'settings', label: 'Account & settings' },
  { id: 'permissions', label: 'Permissions' },
  { id: 'integrations', label: 'Integration settings' },
  { id: 'studio', label: 'Studio registrations in the host' },
])

export const STATUSES = Object.freeze(['bridged', 'host-only', 'studio-native', 'config-only'])

/** Host panel ids (ctx.layout.selectPanel). `null` shows the conversation. Read from the host sources, see probes. */
export const HOST_PANELS = Object.freeze({ plugins: 'plugins', schedules: 'schedules' })
export const STUDIO_PACKAGE = '@marsken/dsh-studio'

const P = (file, contains) => Object.freeze({ file, contains })
const HOST_SHORTCUT = 'The host exposes no public API for plugins to open Settings: use the Settings button in the host sidebar (default shortcut: Cmd/Ctrl+Alt+Comma on web, Cmd/Ctrl+Comma on desktop; editable in Settings → General → Shortcuts).'

/* hm: where the capability is presented in the HeyMogul experience: { surface, query?, label }.
   bridge: { service, method, args } resolved by host-bridge.js. */
const ENTRIES = [
  // ── workspaces & sessions ─────────────────────────────────────────────────────────────────────────────────────────────
  {
    id: 'conversation-view', group: 'workspaces', status: 'bridged', label: 'Conversation view',
    description: 'The host\'s chat conversation with the model (sessions, composer, model and permission controls).',
    host: 'Host: main conversation area',
    bridge: { service: 'layout', method: 'selectPanel', args: [null] },
    hm: { surface: 'chat', label: 'Chat → DSH conversation' },
    probe: P('dsh-client-ui-layout/src/client/service.ts', 'null displays the current Conversation'),
  },
  {
    id: 'host-sidebar-toggle', group: 'workspaces', status: 'bridged', label: 'Host sidebar: show / hide',
    description: 'Collapse the DSH host sidebar to its rail, or expand it again. The HeyMogul header offers this so two full navigation shells never compete; the host sidebar itself stays intact.',
    host: 'Host sidebar: its own collapse button (Alt+Meta+B on this host; Mod+B did nothing when tested)',
    bridge: { service: 'layout', method: 'toggleSidebar', args: [] },
    hm: { surface: 'chat', label: 'Header → Host panel' },
    probe: P('dsh-client-ui-layout/src/client/service.ts', 'Toggle the sidebar panel'),
  },
  {
    id: 'new-session', group: 'workspaces', status: 'bridged', label: 'Start a new session',
    description: 'Start a new DSH session in the current or most recent workspace.',
    host: 'Host sidebar: New session',
    bridge: { service: 'uiWorkspace', method: 'startSession', args: [] },
    hm: { surface: 'chat', label: 'Chat → New DSH session' },
    probe: P('dsh-client-ui-sidebar/src/client/index.ts', 'startSession(workspaceId?'),
  },
  {
    id: 'workspace-session-list', group: 'workspaces', status: 'host-only', label: 'Workspaces and session list',
    description: 'Browse workspaces and sessions: search, archive, pin, reorder, rename.',
    host: 'Host sidebar: Workspaces',
    note: 'No public client API lists or renders the workspace tree for other plugins; it stays in the host sidebar.',
    hm: { surface: 'chat', label: 'Chat → Where sessions live' },
    probe: P('dsh-client-ui-workspace/src/client/index.ts', 'sidebar.workspaces'),
  },

  // ── plugins & plugin market ───────────────────────────────────────────────────────────────────────────────────────────
  {
    id: 'plugins-installed', group: 'plugins', status: 'bridged', label: 'Plugins — Installed',
    description: 'The host Plugins page: installed bundles, enable/disable, install/remove, updates.',
    host: 'Host sidebar: Plugins → Installed',
    bridge: { service: 'pluginNavigation', method: 'openList', args: [] },
    hm: { surface: 'apps', query: { tab: 'installed' }, label: 'Apps → Installed' },
    permission: 'Host plugin-manager permissions apply unchanged: changes need the host\'s own confirmation / permission.',
    probe: P('dsh-client-ui-plugin-manager/src/client/index.ts', "ctx.reflect.provide('pluginNavigation'"),
  },
  {
    id: 'plugin-configuration', group: 'plugins', status: 'bridged', label: 'Plugin configuration (this plugin)',
    description: 'Open this plugin\'s own details page in the host Plugins page: version, enablement and configuration.',
    host: 'Host sidebar: Plugins → Studio',
    bridge: { service: 'pluginNavigation', method: 'openBundle', args: [STUDIO_PACKAGE] },
    hm: { surface: 'apps', query: { tab: 'installed' }, label: 'Apps → Installed → Studio' },
    permission: 'Host plugin-manager permissions apply unchanged.',
    probe: P('dsh-client-ui-plugin-manager/src/client/index.ts', 'openBundle'),
  },
  {
    id: 'plugin-market', group: 'plugins', status: 'bridged', label: 'Plugin Market (Discover)',
    description: 'Browse plugin indexes and install a listed version after confirmation.',
    host: 'Host sidebar: Plugins → Discover (needs the experimental "Custom plugin indexes" bundle)',
    bridge: { service: 'pluginNavigation', method: 'openList', args: [] },
    limit: 'The host API opens the Plugins page on the Installed tab; there is no API to open Discover directly, so pick the Discover tab once there.',
    hm: { surface: 'apps', query: { tab: 'marketplace' }, label: 'Apps → Marketplace' },
    permission: 'Indexes are third-party content; the host asks for confirmation before installing.',
    probe: P('dsh-client-ui-plugin-market/src/client/index.ts', "id: 'discover'"),
  },
  {
    id: 'plugin-inventory-settings', group: 'plugins', status: 'host-only', label: 'Settings → Plugins (plugin inventory)',
    description: 'The plugin inventory tab inside host Settings.',
    host: 'Host Settings → Plugins',
    note: HOST_SHORTCUT,
    hm: { surface: 'workspace-settings', query: { section: 'host' }, label: 'Workspace Settings → DSH host' },
    probe: P('dsh-client-ui-settings-plugin-inventory/src/client/index.ts', "id: 'all'"),
  },

  // ── automation tasks ──────────────────────────────────────────────────────────────────────────────────────────────────
  {
    id: 'automation-tasks', group: 'automation', status: 'bridged', label: 'Automation tasks',
    description: 'Scheduled instructions that the HOST delivers to a conversation (Once / every N minutes or hours / daily / weekly / monthly / custom), with Run now, Pause, Resume, Records and Delete.',
    host: 'Host sidebar: Automation tasks',
    bridge: { service: 'layout', method: 'selectPanel', args: [HOST_PANELS.schedules] },
    semantics: 'Automation tasks deliver a message to a CONVERSATION. They are not HeyMogul Routines (a schedule-trigger record referencing a process_id that spawns a process_run) and are never merged with them.',
    hm: { surface: 'automation', label: 'More → Automation (DSH)' },
    permission: 'Host schedule service semantics unchanged (the model uses schedule_create / list / view / edit).',
    probe: P('dsh-client-ui-schedule/src/client/index.ts', "'schedules' as MainPanelId"),
  },

  // ── more & developer entries ──────────────────────────────────────────────────────────────────────────────────────────
  {
    id: 'host-more-menu', group: 'more', status: 'host-only', label: 'Host "More" menu (entry customization)',
    description: 'The host\'s own sidebar More menu for pinning/ordering sidebar entries and discovering plugins.',
    host: 'Host sidebar: More',
    note: 'It is the host\'s entry customization, separate from the HeyMogul More menu (Sites, Knowledge, Automation).',
    hm: { surface: 'workspace-settings', query: { section: 'host' }, label: 'Workspace Settings → DSH host' },
    probe: P('dsh-client-ui-entry-customization/src/client/index.ts', 'sidebar.panellist.actions'),
  },
  {
    id: 'cordis-panel', group: 'more', status: 'host-only', label: 'Cordis developer panel',
    description: 'Developer panel in the sidebar footer.',
    host: 'Host sidebar footer',
    note: 'A developer tool in the host sidebar footer; it stays there and has no public API for plugins to open it.',
    hm: { surface: 'workspace-settings', query: { section: 'host' }, label: 'Workspace Settings → DSH host' },
    probe: P('dsh-client-ui-cordis/src/client/index.ts', 'cordis-panel'),
  },

  // ── account & settings ────────────────────────────────────────────────────────────────────────────────────────────────
  ...[
    ['settings-account', 'Settings → Account', 'Account, sign-in and model sign-in.', 'dsh-client-ui-settings-account/src/client/index.ts', "name: 'settings.section', id: 'account'"],
    ['settings-general', 'Settings → General', 'Language, appearance, font size, shortcuts, link opening, performance, transcript view, composer Enter, permission, version, update channel, developer tools, session log.', 'dsh-client-ui-settings-general/src/client/index.ts', "id: 'general'"],
    ['settings-models', 'Settings → Models', 'Model providers, API keys and the model catalog.', 'dsh-client-ui-settings-models/src/client/index.ts', "id: 'models'"],
    ['settings-agent-presets', 'Settings → Agent presets', 'Agent presets (standard / minimal / cordis / ptc …).', 'dsh-client-ui-agent-preset/src/client/index.ts', "id: 'agent-presets'"],
    ['settings-open-document', 'Settings → Open settings document', 'Open the settings document (host configuration file).', 'dsh-client-ui-settings-general/src/client/index.ts', "id: 'open-document'"],
  ].map(([id, label, description, file, contains]) => ({
    id, group: 'settings', status: 'host-only', label, description, host: `Host ${label}`, note: HOST_SHORTCUT,
    hm: { surface: 'workspace-settings', query: { section: 'host' }, label: 'Workspace Settings → DSH host' },
    permission: 'Host account and credential boundaries unchanged; Studio never reads or proxies them.',
    probe: P(file, contains),
  })),

  // ── permissions ───────────────────────────────────────────────────────────────────────────────────────────────────────
  {
    id: 'permission-presets', group: 'permissions', status: 'host-only', label: 'Permission presets (sandbox / approval)',
    description: 'The composer\'s permission control and the Settings → General permission row.',
    host: 'Host composer: permission control; Settings → General → Permission',
    note: 'Per-session sandbox and approval presets stay with the host session. Studio dispatch sessions use Studio\'s own Auto-dispatch sandbox setting.',
    hm: { surface: 'workspace-settings', query: { section: 'agents' }, label: 'Workspace Settings → Auto-dispatch (Studio sessions) + DSH host' },
    permission: 'Unchanged host permission model.',
    probe: P('dsh-client-ui-permission-presets/src/client/index.ts', 'conversation.input.permission'),
  },
  {
    id: 'studio-access', group: 'permissions', status: 'studio-native', label: 'Studio permissions & audit',
    description: 'Studio member roles (read / member / admin), write-route access and the audit log.',
    host: 'Studio: Workspace Settings → Permissions & Audit',
    hm: { surface: 'workspace-settings', query: { section: 'access' }, label: 'Workspace Settings → Permissions & Audit' },
    permission: 'Admin-only writes exactly as before (src/host/access.js).',
  },

  // ── integration settings ──────────────────────────────────────────────────────────────────────────────────────────────
  ...[
    ['github', 'GitHub', 'Repositories, branches, pull requests, CI and TEST deployment.'],
    ['alerts', 'Human Alerts', 'Webhook / Slack-style alerts.'],
    ['regulated', 'Regulated (PHI)', 'Project-level PHI screening.'],
    ['v8registry', 'Jobs & Agents', 'Jobs, agent profiles and model routing.'],
    ['domains', 'Domains', 'The domain registry behind every Domain dropdown.'],
    ['docs', 'Document Destination', 'Where deliverables are archived.'],
    ['health', 'Integration Health', 'Connection health of every Studio integration.'],
    ['ldap', 'Unified Sign-in (LDAP)', 'Directory sign-in and the local super-admin account.'],
    ['storage', 'Data & Backup', 'Snapshots and storage.'],
  ].map(([section, label, description]) => ({
    id: `studio-${section}`, group: 'integrations', status: 'studio-native', label: `Studio — ${label}`, description,
    host: `Studio: Workspace Settings → ${label}`,
    hm: { surface: 'workspace-settings', query: { section }, label: `Workspace Settings → ${label}` },
    permission: 'Admin-only writes exactly as before; secrets stay in the 0600 vault.',
  })),
  {
    id: 'host-mcp', group: 'integrations', status: 'config-only', label: 'MCP servers (host)',
    description: 'MCP client connections are configured as profile overlay rows for @deepseek-ai/dsh-mcp-client.',
    host: 'Host profile overlay + Plugins page (bundle configuration)', note: 'Configuration, not a UI surface: see the host guide "mcp-memory".',
    hm: { surface: 'apps', query: { tab: 'installed' }, label: 'Apps → Installed' },
    probe: P('dsh/docs/user/guide/mcp-memory.md', 'dsh-mcp-client'),
  },
  {
    id: 'host-network-proxy', group: 'integrations', status: 'config-only', label: 'Network proxy (host)',
    description: 'Outbound traffic follows the standard proxy environment variables, read at launch.',
    host: 'Environment variables (HTTPS_PROXY / HTTP_PROXY)', note: 'Environment configuration, not a UI surface: see the host guide "network-proxy".',
    hm: { surface: 'workspace-settings', query: { section: 'host' }, label: 'Workspace Settings → DSH host' },
    probe: P('dsh/docs/user/guide/network-proxy.md', 'HTTPS_PROXY'),
  },
  {
    id: 'host-github-review', group: 'integrations', status: 'config-only', label: 'GitHub review overlay (host)',
    description: 'Opt-in overlay: a signed GitHub endpoint that creates read-only review sessions. Separate from Studio\'s GitHub integration.',
    host: 'Host profile overlay', note: 'Configuration, not a UI surface: see the host guide "github-review".',
    hm: { surface: 'workspace-settings', query: { section: 'host' }, label: 'Workspace Settings → DSH host' },
    probe: P('dsh/docs/user/guide/github-review.md', 'DSH_GITHUB_WEBHOOK_SECRET'),
  },

  // ── what the Studio plugin itself registers in the host (must stay). The evidence points at the REAL bundle entry (web/src/main.jsx),
  //    NOT at the generated legacy.js, whose apply() the bundle never calls. ──────────────────────────────────────────────────
  {
    id: 'studio-main-panel', group: 'studio', status: 'studio-native', label: 'Studio main panel',
    description: 'The Studio panel the host opens from its sidebar.',
    host: 'Host sidebar: Studio', registration: [{ slot: 'main', file: 'web/src/main.jsx', contains: "ctx.slots.inject('main'" }],
    hm: { surface: 'inbox', label: 'The HeyMogul shell' },
  },
  {
    id: 'studio-sidebar-entry', group: 'studio', status: 'studio-native', label: 'Studio sidebar entry',
    description: 'The Studio entry in the host\'s panel list.',
    host: 'Host sidebar panel list', registration: [{ slot: 'sidebar.panellist', file: 'web/src/main.jsx', contains: "ctx.slots.inject('sidebar.panellist'" }],
    hm: { surface: 'inbox', label: 'The HeyMogul shell' },
  },
  {
    id: 'studio-featured-plugins', group: 'studio', status: 'studio-native', label: 'Featured plugins tab in host Plugins',
    description: 'Studio\'s contribution to the host Plugins page.',
    host: 'Host Plugins page tab', registration: [{ slot: 'plugins.tab', file: 'web/src/main.jsx', contains: 'studio.installFeatured(ctx)' }, { slot: 'plugins.tab', file: 'client.src.js', contains: "ctx.slots.inject('plugins.tab'" }],
    hm: { surface: 'apps', query: { tab: 'installed' }, label: 'Apps → Installed' },
  },
]

export const HOST_CAPABILITIES = Object.freeze(ENTRIES.map(entry => Object.freeze({ ...entry })))

/** Host registrations the audit scanner looks for, and the inventory entry (or explicit ignore) each one maps to.
 *  A registration found in the host sources that is in neither list FAILS the audit: that is how a lost capability is caught. */
export const SCANNED = Object.freeze({
  'sidebar.panellist': { plugins: 'plugins-installed', schedules: 'automation-tasks' },
  'sidebar.panellist.actions': { 'entry-customization': 'host-more-menu' },
  'settings.section': {
    account: 'settings-account', general: 'settings-general', models: 'settings-models', 'agent-presets': 'settings-agent-presets', plugins: 'plugin-inventory-settings',
  },
  'settings.plugins.tab': { all: 'plugin-inventory-settings' },
  'plugins.tab': { discover: 'plugin-market' },
  'sidebar.footer.action': { 'cordis-panel': 'cordis-panel' },
  'settings.action': { 'open-document': 'settings-open-document' },
  'conversation.input.permission': { '*': 'permission-presets' },
  'conversation.input.model': { '*': 'conversation-view' },
  'conversation.input.plan': { '*': 'conversation-view' },
  'sidebar.workspaces': { '*': 'workspace-session-list' },
  'settings.launcher': { '*': 'settings-account' },
  'settings.general.item': Object.fromEntries([
    'language', 'link-opening', 'performance-usage', 'transcript-view', 'composer-enter', 'permission', 'current-version', 'desktop-update-channel',
    'developer-tools', 'shortcuts', 'appearance', 'font-size', '*',
  ].map(id => [id, 'settings-general'])),
})

export const entryById = id => HOST_CAPABILITIES.find(entry => entry.id === id)
export const entriesOf = group => HOST_CAPABILITIES.filter(entry => entry.group === group)
export const bridgedEntries = () => HOST_CAPABILITIES.filter(entry => entry.status === 'bridged')
