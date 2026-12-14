# HeyMogul Website Product Surfaces & Architecture Map

> **Source of Truth:** Checkout `/Volumes/MogulFast/mogul-work/ui-work/rollup-switcher` (`branch: feat/team-dm-panel`).  
> **Methodology:** Every claim cites `path:line` and is marked `[VERIFIED]` (read directly from codebase) or `[INFERRED]`. Excludes retired/unbuilt Processes, Projects, and More (Sites/Knowledge) surfaces per owner directive.

---

## 1. Scope & Location Hierarchy

### 1.1 Routes & URL Patterns
| URL Shape | Scope Mode | Description | Evidence |
| :--- | :--- | :--- | :--- |
| `/w/:ws/l/:loc/<pillar>` | `single` | Exact single location in one workspace | `src/shared/workspace-shell/scope.ts:5` [VERIFIED] |
| `/w/:ws/l/all/<pillar>` | `allLocations` | All locations under one workspace | `src/shared/workspace-shell/scope.ts:8` [VERIFIED] |
| `/w/:ws/l/multi/<pillar>?locs=a,b` | `multiLocations` | Filtered locations in one workspace | `src/shared/workspace-shell/scope.ts:8` [VERIFIED] |
| `/w/all/l/all/<pillar>` | `allWorkspaces` | Cross-workspace aggregate | `src/shared/workspace-shell/scope.ts:9` [VERIFIED] |
| `/w/multi/l/all/<pillar>?ws=a,b` | `multiWorkspaces` | Filtered workspaces aggregate | `src/shared/workspace-shell/scope.ts:10` [VERIFIED] |

### 1.2 Data, Components & Behavior
- **Components:** `RollupSwitcher.tsx` (`src/shared/workspace-shell/RollupSwitcher.tsx:1-240` [VERIFIED]), `ScopeRowPills.tsx` (`src/shared/workspace-shell/ScopeRowPills.tsx:1-55` [VERIFIED]).
- **Parsing & Safety:** `parseScope(ws, loc, search)` (`scope.ts:66-105` [VERIFIED]). Empty multi-selection is fail-closed (returns zero rows, never widening to all) (`scope.ts:18-20` [VERIFIED]).
- **State Model:** Pure URL state. Dropdowns change URL segments and queries directly.
- **Porting Notes:** Small. Plain React state or URL params. No external libraries required.

---

## 2. Top Bar Surface

### 2.1 Specification & Layout
- **Component:** `WorkspaceTopBar.tsx` (`src/shared/workspace-shell/WorkspaceTopBar.tsx:41-223` [VERIFIED]).
- **Visuals:** Height 48px, white bar, border bottom (`WorkspaceTopBar.tsx:64` [VERIFIED]).
  1. *Brand:* Gradient avatar square with initials (e.g. `HM`) + platform name from `usePlatformSettings()` (`WorkspaceTopBar.tsx:72-80` [VERIFIED]).
  2. *Scope Picker:* `RollupSwitcher` with workspace and location pills (`WorkspaceTopBar.tsx:84-88` [VERIFIED]).
  3. *Device Preview:* Buttons for desktop (`Monitor`), tablet (`Tablet`), phone (`Smartphone`), setting `?preview=` query param (`WorkspaceTopBar.tsx:101-127` [VERIFIED]).
  4. *`+ Create` Action:* Dropdown with "New work item" and "New handoff". In rollup mode, opens modal `WriteTargetDialog` to select destination workspace/location (`WorkspaceTopBar.tsx:129-168, 208-218` [VERIFIED]).
  5. *Workbench Toggle:* Shows `<PanelRight>` icon if open tabs == 0; shows rounded badge with open tab count (e.g. `3`) if tabs > 0 (`WorkspaceTopBar.tsx:196-205` [VERIFIED]).
- **Porting Notes:** Small (~220 lines). Replace `usePlatformSettings` with static or config values; replace router `useSearchParams` with URL/state setter.

---

## 3. The Right Workbench (Universal Side Panel)

### 3.1 Architecture, Tab Registry & Skeleton Status
- **Component:** `RightWorkbench.tsx` (`src/shared/workspace-shell/workbench/RightWorkbench.tsx:45-237` [VERIFIED]).
- **Dimensions & Mounting:** Width fixed at 380px (`w-[380px] shrink-0 border-l bg-background`, `RightWorkbench.tsx:120` [VERIFIED]). Mounted inside `WorkspaceShellLayout` next to `<Outlet />` (`src/shared/workspace-shell/WorkspaceShellLayout.tsx:168` [VERIFIED]); available on **all** shell pages.
- **Tab Kinds (`WORKBENCH_TABS`, `src/shared/workspace-shell/routes.ts:30-41` [VERIFIED]):**
  | Tab Kind | Label | Content / Component | Status in Branch |
  | :--- | :--- | :--- | :--- |
  | `start` | "Start here" | Generic skeleton body (`RightWorkbench.tsx:195-233`) | Skeleton / Placeholder [VERIFIED] |
  | `side_chat` | "Side chat" or participant name | If `wbThread`: `<ChatThreadView>` (`RightWorkbench.tsx:176-187`) | **Fully Functional** [VERIFIED] |
  | `inspector` | "Inspector" | `<InspectorPanel>` (`src/shared/workspace-shell/workbench/InspectorPanel.tsx:29-161`) | **Functional Mock** [VERIFIED] |
  | `browser` | "Browser" | Skeleton body + displays `requestedUrl` (`RightWorkbench.tsx:199-206`) | Skeleton with URL [VERIFIED] |
  | `file` | "File" | Generic skeleton body (`RightWorkbench.tsx:195-233`) | Skeleton / Placeholder [VERIFIED] |
  | `dashboard` | "Dashboard" | Generic skeleton body (`RightWorkbench.tsx:195-233`) | Skeleton / Placeholder [VERIFIED] |
  | `app` | "App" | Generic skeleton body (`RightWorkbench.tsx:195-233`) | Skeleton / Placeholder [VERIFIED] |
  | `terminal` | "Terminal" | Generic skeleton body (`RightWorkbench.tsx:195-233`) | Skeleton / Placeholder [VERIFIED] |
  | `new_page` | "New page" | Created on `+` button click (`RightWorkbench.tsx:154-162`) | Skeleton / Placeholder [VERIFIED] |
  | `new_slides` | "New slides" | Generic skeleton body (`RightWorkbench.tsx:195-233`) | Skeleton / Placeholder [VERIFIED] |

### 3.2 Inspector Panel Sub-Surface
- **Component:** `InspectorPanel.tsx` (`src/shared/workspace-shell/workbench/InspectorPanel.tsx:29-161` [VERIFIED]).
- **Sub-Tabs:** Screen | Browser | Data | Files (`InspectorPanel.tsx:13-21` [VERIFIED]), controlled by `?wbPanel=`.
  - `screen`: Mock "Live view of Chief of Staff" screen capture box (`InspectorPanel.tsx:63-70` [VERIFIED]).
  - `browser`: Per-agent browser toggle checkbox ("Let this agent use a browser"), framed sandbox view (`https://proview.caqh.org/psv-portal`), status footer ("● Connected / Latency: 38ms") (`InspectorPanel.tsx:72-124` [VERIFIED]).
  - `data`: Readonly SQL textarea (`SELECT title, updated FROM knowledge LIMIT 5;`) (`InspectorPanel.tsx:127-139` [VERIFIED]).
  - `files`: Lists `data.knowledge` items with category tags (`InspectorPanel.tsx:141-157` [VERIFIED]).

### 3.3 State Model: URL vs Store
- **URL Parameters (`routes.ts:24-27, 141-197` [VERIFIED]):**
  - `wb=open`: Panel visible when `"open"`.
  - `wbTab=<tabId>`: Active tab type.
  - `wbThread=<threadId>`: Specific thread for `side_chat` tabs.
  - `wbPanel=screen|browser|data|files`: Active sub-panel for `inspector`.
  - `wbUrl=<url>`: Target URL for `browser` tab.
  - *Closing Behavior:* `buildWorkbenchQuery(..., { open: false })` deletes `wb`, `wbTab`, and `wbThread` from URL (`routes.ts:193-197` [VERIFIED]).
- **Store State (`store.ts:27-75` [VERIFIED]):**
  - Uses native `useSyncExternalStore` (zero external dependencies).
  - Holds `tabs: WorkbenchTabRecord[]` and `activeTabId: string | null`.
  - Initial tabs count is 3: `Inspector`, `Side chat`, `Start here` (`store.ts:40-47` [VERIFIED]).
  - Remembers `lastOpenedTab` and `lastOpenedChatThread` across panel close/reopen (`store.ts:55-75` [VERIFIED]).
- **Top Bar '3' Badge:** Reflects `state.tabs.length` (`WorkspaceTopBar.tsx:54-56, 196-205` [VERIFIED]).

### 3.4 Triggers & Open Mechanics
| Trigger Source | Action | Target / Parameters Passed | Evidence |
| :--- | :--- | :--- | :--- |
| Top Bar Toggle | Click `topbar-workbench-toggle` | Toggles open/close; restores `lastWorkbenchTab()` | `WorkspaceTopBar.tsx:177` [VERIFIED] |
| Ask MOGUL Pill | Click `ask-mogul-pill` | Sets `open: true`, `lastTab`, `lastThread` | `AskMogulPill.tsx:30` [VERIFIED] |
| Team Pinned Row | Click participant row | `openWorkbenchChatTab(...)`, sets `wbTab=side_chat&wbThread=<id>` | `TeamDmList.tsx:76` [VERIFIED] |
| Team Roster Button | Click "Chat 1-on-1" | `openWorkbenchChatTab(...)`, sets `wbTab=side_chat&wbThread=<id>` | `TeamPillar.tsx:128,173` [VERIFIED] |
| Chat Thread Header | Click "Inspector" link | Sets `wb=open&wbTab=inspector` | `ChatThreadView.tsx:148` [VERIFIED] |
| Tab Bar `+` Button | Click `wb-add-tab` | Adds `new_page` tab to store and focuses it | `RightWorkbench.tsx:154` [VERIFIED] |

### 3.5 Thread Binding & Multi-DM Isolation
- In `RightWorkbench.tsx:77-86` [VERIFIED], when `wb.tab === "side_chat"` and `wbThread` is present, it looks up the specific thread by ID and mounts `<ChatThreadView>` with messages filtered strictly to that `threadId`.
- Messages and unread states are stored separately per `threadId` in `chatStore.ts` (`state.messages[threadId]`, `src/shared/workspace-shell/chat/chatStore.ts:14-17` [VERIFIED]).
- `openWorkbenchChatTab` (`store.ts:127-148` [VERIFIED]) reuses an existing tab if the participant matches, preventing duplicate tabs for the same person/agent.

### 3.6 TypeScript Contract
```ts
export type WorkbenchTab = "start" | "side_chat" | "inspector" | "browser" | "file" | "dashboard" | "app" | "terminal" | "new_page" | "new_slides";

export interface WorkbenchTabChat {
  threadId: string;
  participantId: string;
  participantKind: "human" | "agent";
}

export interface WorkbenchTabRecord {
  id: string;
  type: WorkbenchTab;
  title: string;
  chat?: WorkbenchTabChat;
}

export interface WorkspaceShellState {
  tabs: WorkbenchTabRecord[];
  activeTabId: string | null;
}
```

### 3.7 Porting Notes (Right Workbench)
- **Source Files to Port:** `RightWorkbench.tsx` (239 lines), `InspectorPanel.tsx` (163 lines), `AskMogulPill.tsx` (53 lines), `store.ts` (169 lines), `routes.ts` workbench helpers (~80 lines). Total: ~700 lines.
- **Imports to Replace:** `lucide-react` icons (`PanelRight`, `Sparkles`, `Bot`); `react-router-dom` hooks (`useSearchParams`, `useParams`, `useLocation`, `Link`) replaced by local/URL state container.
- **Complexity:** Medium. Store uses `useSyncExternalStore` which runs in any standard React host.

---

## 4. Chat Surface

### 4.1 Route & Layout Hierarchy
- **Route:** `/w/:workspaceId/l/:locationId/chat[/(session|dm|group)/:id]` (`src/shared/workspace-shell/routes.ts:8`, `src/shared/workspace-shell/chat/chatModel.ts:4-9` [VERIFIED]).
- **Components:** `ChatPillar.tsx` (`src/shared/workspace-shell/pages/ChatPillar.tsx:21-149` [VERIFIED]), `ChatSidebar.tsx` (`src/shared/workspace-shell/chat/ChatSidebar.tsx:41-272` [VERIFIED]), `ChatThreadView.tsx` (`src/shared/workspace-shell/chat/ChatThreadView.tsx:44-285` [VERIFIED]).
- **Sidebar Modes (`?mode=`):**
  1. *Sessions (`?mode=sessions` or default):* Lists active threads with title, `@` mention badge (`thread.hasMention`), and unread pill badge (`thread.unreadCount`) (`ChatSidebar.tsx:98-122` [VERIFIED]).
  2. *Roster (`?mode=roster`):* Chief of Staff card at top, "Everyone" count, "Group chats" section with `+ New` button, and Department sections listing members (with presence dot: green online, amber away, red busy, grey offline) and agents (`agent` badge) (`ChatSidebar.tsx:124-268` [VERIFIED]).

### 4.2 Messages, GenUI Proposal Card & Actions
- **Header Actions (`ChatThreadView.tsx:146-172` [VERIFIED]):**
  - "Inspector" button: Sets `?wb=open&wbTab=inspector`.
  - "Handoff to Work" button: Dispatches `addWorkItem(...)` to `workStore.ts` with type `"handoff"`, title `Handoff from <Thread Title>`, status `"needs_you"`.
- **Inline `GenUiCard` (`src/shared/workspace-shell/genui/GenUiCard.tsx:26-185` [VERIFIED]):**
  - Displays proposed changes (e.g. `insurance_update`, fields: Plan, Member ID).
  - Status badge: `Ready to Save` (pending), `Saved` (approved), `Rejected`, `Failed` (`GenUiCard.tsx:72-104` [VERIFIED]).
  - Editable form inputs while pending (`GenUiCard.tsx:110-138` [VERIFIED]).
  - Direct Actions: "Reject" and "Approve & Save" (calls `decide(...)` in `decisions/decide.ts:68` [VERIFIED]).
  - Deep Link: "Review in Needs you →" links to `/inbox?filter=all&item=w-proposal-<id>` (`GenUiCard.tsx:151-157` [VERIFIED]).
- **Composer & AI Reply:**
  - Suggestion chips: "Audit expiring licenses this month", "Summarise today's clinic bottlenecks", "What needs me before Friday?" (`ChatThreadView.tsx:222-243` [VERIFIED]).
  - Textarea placeholder: `"Message — @ an agent to involve it"`.
  - AI Reply Logic: Agent replies **only** when explicitly `@mentioned` by name (`chatStore.ts:65-74, 94-118` [VERIFIED]).

### 4.3 Porting Notes (Chat)
- **Source Files to Port:** `ChatPillar.tsx` (151 lines), `ChatSidebar.tsx` (274 lines), `ChatThreadView.tsx` (287 lines), `chatModel.ts` (93 lines), `chatStore.ts` (160 lines), `GenUiCard.tsx` (187 lines), `genUiStore.ts` (123 lines). Total: ~1,275 lines.
- **Imports to Replace:** `react-router-dom` links/hooks; `lucide-react` icons (`Paperclip`, `Send`, `PanelLeft`).
- **Complexity:** Medium-Large. Requires bridging message dispatch to host agent execution.

---

## 5. Roster and Team Surface

### 5.1 Route, Tabs & Team DM Panel
- **Route:** `/w/:workspaceId/l/:locationId/team[?tab=roster|map|playbooks]` (`routes.ts:10`, `src/shared/workspace-shell/pages/TeamPillar.tsx:28-291` [VERIFIED]).
- **Sub-Tabs (`TeamPillar.tsx:61-81` [VERIFIED]):**
  1. `roster` ("Departments & Roster"): The default hybrid team view.
  2. `map` ("Team Map"): Aggregate department cards showing human and agent headcount (`TeamPillar.tsx:242-254` [VERIFIED]).
  3. `playbooks` ("Playbooks"): SOP playbooks with assigned agents (`TeamPillar.tsx:256-285` [VERIFIED]).
- **Pinned Team List (`src/shared/workspace-shell/team/TeamDmList.tsx:31-118` [VERIFIED]):**
  - Section header: `PINNED FOR THIS LOCATION`.
  - Lists all humans and agents in the location.
  - Clicking any row calls `useOpenTeamChat()` (`teamChat.ts:82-95` [VERIFIED]), adding a chat tab to `WorkspaceShellStore` and setting URL query `?wb=open&wbTab=side_chat&wbThread=<threadId>`. The main page does not navigate.
- **Department Sections (`TeamPillar.tsx:95-223` [VERIFIED]):**
  - Member row: Initials avatar, name, role, "Chat 1-on-1" button.
  - Agent row: Initials badge, name, "AI Agent" badge, optional "Browser" chip, "Chat 1-on-1" button, and "Details" button (`TeamPillar.tsx:210-216` [VERIFIED]).

### 5.2 Agent Drawer
- **Component:** `AgentDrawer.tsx` (`src/shared/workspace-shell/team/AgentDrawer.tsx:45-234` [VERIFIED]).
- **Panels (`?panel=details|library|computer`):**
  - `details`: Role, status, autonomy level, department (`AgentDrawer.tsx:142-161` [VERIFIED]).
  - `library`: SOP Playbook checkboxes assigned to agent (`AgentDrawer.tsx:163-202` [VERIFIED]).
  - `computer`: "Let this agent use a browser" switch toggle (`AgentDrawer.tsx:204-230` [VERIFIED]).
- **Autonomy Switcher:** Three levels: `Ask Approval`, `Auto-Execute`, `Read only` (`AgentDrawer.tsx:22-32, 120-141` [VERIFIED]).

### 5.3 Porting Notes (Team)
- **Source Files to Port:** `TeamPillar.tsx` (293 lines), `TeamDmList.tsx` (120 lines), `teamChat.ts` (96 lines), `AgentDrawer.tsx` (236 lines), `agentConfigStore.ts` (201 lines). Total: ~946 lines.
- **Imports to Replace:** `lucide-react` (`Bot`), `react-router-dom`.
- **Complexity:** Medium. State storage is completely local via `useSyncExternalStore`.

---

## 6. Inbox Surface

### 6.1 Route, Queue & Filters
- **Route:** `/w/:workspaceId/l/:locationId/inbox[?filter=needs_you|all][&item=<id>]` (`routes.ts:8`, `src/shared/workspace-shell/pages/WorkPillar.tsx:29-309` [VERIFIED]). (Legacy `/work` redirects to `/inbox`, `LegacyWorkRedirect.tsx:1-25` [VERIFIED]).
- **Filters (`WorkPillar.tsx:133-162` [VERIFIED]):**
  - `Needs You (<count>)`: Items with status `"needs_you"`.
  - `All Inbox (<count>)`: Complete item queue.
- **Card Structure (`WorkPillar.tsx:181-305` [VERIFIED]):**
  - Title, area chip (e.g. `NCQA Audit Prep`), source chip (`Credentialing Agent`), relative timestamp (`18m ago`).
  - Summary description.
  - Action Buttons: `Dismiss` (rejects) and `Approve` (`WorkPillar.tsx:241-259` [VERIFIED]).
  - Selected Card (`?item=<id>`): Expands inline audit trail showing timestamp, action, actor, and field values (`WorkPillar.tsx:279-301` [VERIFIED]).

### 6.2 Decision Mechanics & Process Correlation
- Handled by `decideShared` (`src/shared/workspace-shell/decisions/decide.ts:68-176` [VERIFIED]):
  1. Validates that human actor is making the decision (agents strictly blocked).
  2. Updates work item state in `workStore.ts`.
  3. Updates associated proposal state in `genUiStore.ts`.
  4. Releases or halts process run in `processStore.ts` if `executionId` is present (`WorkPillar.tsx:72-100` [VERIFIED]).
  5. Navigates to `${base}?filter=all&item=${item.id}` so decided card remains visible in audit context (`WorkPillar.tsx:112` [VERIFIED]).

### 6.3 Porting Notes (Inbox)
- **Source Files to Port:** `WorkPillar.tsx` (311 lines), `workStore.ts` (148 lines), `decide.ts` (177 lines), `ScopeRowPills.tsx` (55 lines). Total: ~691 lines.
- **Imports to Replace:** `lucide-react` (`Check`), `react-router-dom`.
- **Complexity:** Medium. Decouple `processStore` calls if Processes are omitted.

---

## 7. Apps Directory & Tab Strip Surface

### 7.1 Architecture & Route
- **Route:** `/w/:workspaceId/l/:locationId/apps[/:appSlug]` (`routes.ts:12, 126-139`, `src/shared/workspace-shell/appDirectory/paths.ts:9-37` [VERIFIED]).
- **Components:** `AppsIndex.tsx` (`src/shared/workspace-shell/pages/AppsIndex.tsx:37-40` [VERIFIED]), `AppDirectoryPage.tsx` (`src/shared/workspace-shell/appDirectory/AppDirectoryPage.tsx:19-320` [VERIFIED]), `AppTabs.tsx` (`src/shared/workspace-shell/appDirectory/AppTabs.tsx:64-288` [VERIFIED]).
- **Inside-App Sidebar:** `DynamicSidebar.tsx` strips redundant headers and renders `ShellAppSidebarHeader` ("HeyMogul" logo + "Menu | Team" counter) when `insideWorkspaceShell` is true (`src/shared/navigation/DynamicSidebar.tsx:4632-4690` [VERIFIED]).

### 7.2 Directory Navigation & Views
- **Inner Sidebar:**
  - Search input (`AppDirectoryPage.tsx:48-56` [VERIFIED]).
  - Views: `Installed / My Apps`, `All Apps & Explore`, `Updates & Add-ons` (`AppDirectoryPage.tsx:57-70` [VERIFIED]).
  - Categories: CRM, HR, Compliance, Quality, Analytics, Clinical, Operations, Marketing (`src/shared/workspace-shell/appDirectory/catalog.ts:3-22` [VERIFIED]).
- **Card Metadata:** App initial icon, name, category, badge type (`CORE` / `ADDON` / `ENTERPRISE`), `Premium` tag, `Active` status badge (`AppDirectoryPage.tsx:64-95` [VERIFIED]).
- **CTA Actions:** "Open" (navigates and adds tab), "Request Access" (opens modal), "Start Trial" (`cta.ts:1-60` [VERIFIED]). All access requests are local request-only state (`data-v1="request-only"`, `AppDirectoryPage.tsx:10-14` [VERIFIED]).

### 7.3 Session-Scoped App Tabs
- `AppTabs.tsx` uses a session-scoped React reducer (`useReducer`) (`AppTabs.tsx:65-69` [VERIFIED]).
- Keeps open app tabs in memory; resets when `workspaceId` or `locationId` changes (`AppTabs.tsx:79-89` [VERIFIED]).
- The directory page itself is the primary anchor tab (`APP_DIRECTORY_TAB_KEY`).

### 7.4 Porting Notes (Apps)
- **Source Files to Port:** `AppDirectoryPage.tsx` (extracted essential layout ~400 lines), `catalog.ts` (73 lines), `selectors.ts` (180 lines), `AppTabs.tsx` (288 lines), `tabsReducer.ts` (140 lines). Total: ~1,080 lines.
- **Imports to Replace:** `useTenantModules`, `useActivateFreeTrial`, `RequestAppAccessModal`.
- **Complexity:** Medium-Large. In a standalone DSH plugin, apps can be represented as tool suites or views.

---

## 8. 'Ask MOGUL' Floating Action Button

### 8.1 Behavior & Mechanics
- **Component:** `AskMogulPill.tsx` (`src/shared/workspace-shell/workbench/AskMogulPill.tsx:11-52` [VERIFIED]).
- **Positioning:** Fixed floating pill: `fixed bottom-20 right-6 z-30` (`AskMogulPill.tsx:29` [VERIFIED]).
- **Mutual Exclusivity:** Renders **only** when workbench is closed (`if (wb.open) return null;`, `AskMogulPill.tsx:23` [VERIFIED]). "There is never both a workbench and a pill".
- **Badge Count:** Shows pink pill badge with total unread messages across all threads in scope (`WorkspaceShellLayout.tsx:180-185`, `AskMogulPill.tsx:41-48` [VERIFIED]).
- **Click Trigger:** Reopens workbench using `lastWorkbenchTab()` and `lastWorkbenchChatThread()` (`AskMogulPill.tsx:30-37` [VERIFIED]).
- **Porting Notes:** Small (53 lines). Trivial to port.

---

## 9. Consolidated Entity Model

```ts
// 1. Participant / Member (Human)
export interface Person {
  id: string; // e.g. "m-1-..."
  workspaceId: string;
  locationIds: string[];
  department: string;
  name: string; // e.g. "Avery Quinn"
  role: string; // e.g. "Practice Manager"
  presence: "online" | "away" | "busy" | "offline";
}

// 2. Hybrid Workforce Worker (AI Agent)
export interface Agent {
  id: string; // e.g. "a-1-..."
  workspaceId: string;
  locationIds: string[] | "all";
  department: string;
  name: string; // e.g. "Chief of Staff"
  role: string; // e.g. "Coordinates work"
  autonomy: "autonomous" | "ask_approval" | "read_only";
  status: "online" | "working" | "paused";
}

// 3. Department
export interface Department {
  id: string;
  workspaceId: string;
  name: string; // e.g. "Front Office", "Clinical", "Operations", "Billing"
  humanIds: string[];
  agentIds: string[];
}

// 4. Playbook (Agent SOP)
export interface Playbook {
  id: string;
  workspaceId: string;
  name: string;
  instructions: string;
  agentIds: string[];
}

// 5. Chat Thread & DM
export interface Thread {
  id: string;
  workspaceId: string;
  locationId: string | null;
  type: "chief" | "session" | "dm_human" | "dm_agent" | "group_human" | "group_hybrid" | "project";
  title: string;
  unreadCount: number;
  hasMention: boolean;
}

// 6. Chat Message
export interface Message {
  id: string;
  threadId: string;
  senderId: string; // "me" | member.id | agent.id
  senderType: "human" | "agent";
  body: string;
  createdAt: string;
  seenBy: string[];
  genUiCard?: GenUiProposal;
}

// 7. Inline Generative UI Proposal
export interface GenUiProposal {
  id: string;
  proposalId: string;
  kind: string; // e.g. "insurance_update"
  status: "pending" | "approved" | "rejected" | "failed";
  payload: {
    summary?: string;
    fields?: Array<{ label: string; value: string }>;
    [key: string]: unknown;
  };
  resultLabel?: string; // e.g. "Saved to the record"
}

// 8. Work Item (Inbox Approval / Handoff / Task)
export interface WorkItem {
  id: string;
  workspaceId: string;
  locationId: string;
  type: "approval" | "handoff" | "task" | "escalation";
  title: string;
  source: string; // e.g. "Credentialing Agent", "Chat (GenUI)"
  status: "needs_you" | "approved" | "rejected" | "done";
  summary?: string;
  at?: string; // e.g. "18m ago"
  area?: string; // e.g. "NCQA Audit Prep"
  proposalId?: string; // correlated GenUi proposal
  executionId?: string; // correlated process execution
}

// 9. Decision Audit Log Entry
export interface DecisionAuditEntry {
  itemId: string;
  workspaceId: string;
  locationId: string;
  action: "approved" | "rejected";
  actorId: string; // e.g. "me"
  at: string;
  fields?: Array<{ label: string; value: string }>;
}

// 10. Workbench Tab Record
export interface WorkbenchTabRecord {
  id: string;
  type: "start" | "side_chat" | "inspector" | "browser" | "file" | "dashboard" | "app" | "terminal" | "new_page" | "new_slides";
  title: string;
  chat?: {
    threadId: string;
    participantId: string;
    participantKind: "human" | "agent";
  };
}

// 11. Location Scope
export interface Scope {
  mode: "single" | "allLocations" | "multiLocations" | "allWorkspaces" | "multiWorkspaces";
  workspaceId: string;
  locationId?: string;
  locationIds?: string[];
  workspaceIds?: string[];
}
```

---

## 10. Map to DSH Host Concepts

| HeyMogul Entity | Backed by DSH Concept | Notes / Fit |
| :--- | :--- | :--- |
| **Workspace / Location Scope** | DSH Workspace / Working Directory | Maps cleanly to DSH active session workspace / worktree path. |
| **Agent (`MockAgent`)** | DSH Agent Preset | `autonomy` maps to DSH sandbox permission modes (`workspace-write` vs `danger-full-access`). |
| **Person (`MockMember`)** | HeyMogul-only (or Host User Profile) | DSH is single-seat local harness; multiple human teammates are simulated or represented as external actors. |
| **Department / Team** | DSH Subagent Team | Maps directly to DSH subagent collaboration tree (`team_task_*`, `list_agents`). |
| **Playbook (`MockPlaybook`)** | DSH Skill (`~/.dsh/skills/`) | `instructions` map 1:1 to DSH Markdown skills loaded via `skill` tool. |
| **Chat Thread (Session/Chief)** | DSH Primary Session | `chief` thread maps to root agent chat; other sessions map to DSH persisted sessions. |
| **Chat DM (`dm_human`/`dm_agent`)** | DSH Subagent Channel (`send_message`) | Direct communication with specific background agent or expert. |
| **Group Chat (`group_hybrid`)** | DSH Team Broadcast | Channel shared by lead agent and subagents. |
| **GenUi Proposal (`GenUiProposal`)** | DSH Host Approval Prompt | Maps to DSH user confirmation / approval prompt before writing or executing tools. |
| **WorkItem (`approval` / `handoff`)** | HeyMogul Studio Card / Task | Correlates to Studio card handoffs (`studio_task_update`, `studio_emit_event`). |
| **Decision Audit (`AuditEntry`)** | DSH Event Log / Audit Receipt | Immutable record of human sign-off on an action. |
| **Workbench Side Panel** | DSH Client Plugin Tool Panel | Can be mounted in host client slot or companion dock beside chat. |
| **Inspector Panel (Browser Sandbox)** | DSH Browser Extension Bridge | Bridges directly to DSH browser tools (`browser_snapshot`, `browser_type`, `browser_click`). |

---

## 11. Top 10 Critical Gaps & Ambiguities

1. **Workbench Resizing & Mobile Mode:** The workbench width is hardcoded to `380px` (`RightWorkbench.tsx:120` [VERIFIED]). There is no resize drag-handle, nor is there a mobile sheet/drawer adaptation implemented on this branch.
2. **Missing Real Browser Sandbox in Inspector:** Inspector's "Browser" tab displays a mocked static address bar (`https://proview.caqh.org/psv-portal`) and synthetic connected/latency metrics (`InspectorPanel.tsx:85-123` [VERIFIED]); no iframe or live WebSocket stream is connected.
3. **Agent Autonomy Execution Link:** The Agent Drawer allows setting autonomy (`Ask Approval`, `Auto-Execute`, `Read only`, `AgentDrawer.tsx:120-141` [VERIFIED]), but this only updates in-memory `agentConfigStore`; it does not yet gate actual tool execution.
4. **App Directory Access Management:** "Manage access" and "Install" actions in the Apps Directory are request-only placeholders (`data-v1="request-only"`, `AppDirectoryPage.tsx:10-14` [VERIFIED]); billing, RBAC grants, and live provisioning are unbuilt.
5. **Session-Scoped App Tabs Non-Persistence:** App tabs in `AppTabs.tsx` are kept purely in React component state (`useReducer`, `AppTabs.tsx:65-69` [VERIFIED]); refreshing the page loses all open app tabs and resets to directory.
6. **Chat Send Backend Mock:** Sending a message in `chatStore.ts:77-119` [VERIFIED] appends to local store state and generates a hardcoded simulated reply (`"<Agent> is on it. (Sample reply — no backend yet.)"`); no LLM API or socket is hooked up.
7. **Inbox List-Level Approval Safety:** `WorkPillar.tsx:251-258` [VERIFIED] exposes direct "Approve" and "Dismiss" buttons on cards in the list view, whereas parity spec P04 §4.5 calls for strict 2-step decision review.
8. **Rollup Scope Location Data Resolution:** Multi-location query tokens in `?locs=` are opaque strings (`scope.ts:21-26` [VERIFIED]); resolution depends on `workspaceLocationsCache.ts` and falls back to synthetic placeholders if not in cache.
9. **No Keyboard Shortcuts for Workbench:** No global hotkey (e.g. `Cmd+B` or `Cmd+\`) is registered for toggling the workbench; it can only be opened via mouse clicks on top bar, Ask MOGUL, or team rows.
10. **Thread Selection URL Fallback Race:** When navigating to bare `/chat` on mobile, default selection logic automatically picks the Chief thread unless `?pane=list` is explicitly passed (`ChatPillar.tsx:40-48` [VERIFIED]), requiring workarounds to keep the list visible.
