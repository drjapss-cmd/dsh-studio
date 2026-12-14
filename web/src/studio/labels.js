/* Display labels and enumerations shared by the board, drawers and forms.
   Pure tables — no React, no API access — so they can be imported by any
   page module without dragging the panel along. */

/* 角色位的展示名：内置五个（产品/架构/研发/测试/运营）。
   config.roles 里新加的自定义岗位（finance / support…）没有内置文案，界面回落显示 id 本身。 */
export const ROLE_LABEL = { product: 'Product', architect: 'Architect', dev: 'Developer', qa: 'QA', ops: 'Operations' }
/** 一份配置里的角色白名单（含默认兜底）：面板渲染「角色位」下拉时用它，别写死数组。 */
export const knownRoles = config => (Array.isArray(config?.roles) && config.roles.length > 0
  ? config.roles
  : ['product', 'architect', 'dev', 'qa', 'ops'])
/** 角色 id → 展示名（自定义岗位回落成 id）。 */
export const roleLabel = (role, config) => ROLE_LABEL[role] ?? String(role ?? '')
export const PRIORITY_LABEL = { urgent: 'Urgent', normal: 'Normal', relaxed: 'Relaxed' }
export const TYPE_LABEL = { requirement: 'Requirement', bug: 'Bug', design: 'Design', dev: 'Development', test: 'Testing', ops: 'Ops' }
export const SEVERITY_LABEL = { p0: 'P0 Critical', p1: 'P1 Major', p2: 'P2 Normal', p3: 'P3 Minor' }
export const ARTIFACT_KINDS = ['requirement', 'design', 'prototype', 'mr', 'cases', 'report', 'release', 'doc', 'screenshot', 'other']
export const ARTIFACT_KIND_LABEL = { requirement: 'Requirement', design: 'Design', mr: 'Pull request', cases: 'Test cases', report: 'Report', release: 'Release', doc: 'Document', screenshot: 'Screenshot', other: 'Other', prototype: 'Prototype' }
export const ARTIFACT_STATUS = ['draft', 'delivered', 'accepted']
export const CASE_RESULTS = ['pending', 'pass', 'fail', 'skip']
export const CASE_RESULT_LABEL = { pending: 'Not run', pass: 'Passed', fail: 'Failed', skip: 'Skipped' }
export const CASE_TYPES = ['functional', 'api', 'ui', 'performance', 'security', 'other']
export const CASE_TYPE_LABEL = { functional: 'Functional', api: 'API', ui: 'UI', performance: 'Performance', security: 'Security', other: 'Other' }
/* 三层测试：界面上按这个顺序排，服务端口径在 src/host/test-plan.js。
   「其它」不是必须覆盖的一层（一次性探针之类），所以不标 full。 */
export const CASE_TIERS = ['unit', 'integration', 'e2e', 'other']
export const CASE_TIER_LABEL = { unit: 'Unit', integration: 'Integration', e2e: 'End-to-end', other: 'Other' }
export const CASE_TIER_FULL = { unit: 'Unit tests', integration: 'Integration tests', e2e: 'End-to-end tests', other: 'Other' }
export const CASE_TIER_HINT = {
  unit: 'Runs the repo unit-test command: functions, branches, boundary values (shell cases)',
  integration: 'API / database / inter-service contracts (multi-step http or db cases)',
  e2e: 'Opens a real browser and walks the main flow and error paths from the user entry point (browser cases)',
  other: 'Other probes with executable assertions; not counted in the three-tier verdict',
}
export const CASE_PRIORITIES = ['p0', 'p1', 'p2', 'p3']
export const ARTIFACT_STATUS_LABEL = { draft: 'Draft', delivered: 'Delivered', accepted: 'Accepted' }
export const CODING_REVIEW_LABEL = { pending: 'Pending review', approved: 'Approved', changes_requested: 'Changes requested' }
export const CODING_CHANGE_LABEL = { added: 'Added', modified: 'Modified', deleted: 'Deleted' }
export const PROJECT_STATUS_LABEL = { active: 'Active', paused: 'Paused', archived: 'Archived' }
export const ITERATION_STATUS_LABEL = { planned: 'Planned', active: 'Active', closed: 'Closed' }
export const STRATEGY_LABEL = { round_robin: 'Round-robin', best_match: 'Best match', lead: 'Lead assigns' }
export const REQ_STATUS_ORDER = ['draft', 'review', 'active', 'delivered', 'closed']
export const DOC_KIND_LABEL = { prd: 'PRD', proto: 'Prototype', acceptance: 'Acceptance criteria', other: 'Other' }
export const DOC_KIND_ORDER = ['prd', 'proto', 'acceptance', 'other']
export const DOC_STATUS_LABEL = { draft: 'Draft', review: 'In review', baseline: 'Effective' }
export const RELEASE_STATUS_ORDER = ['draft', 'candidate', 'approved', 'released', 'rolled_back']
export const REQ_STATUS_LABEL = { draft: 'Draft', review: 'Pending review', active: 'Active', delivered: 'Delivered', closed: 'Closed' }
export const RELEASE_STATUS_LABEL = { draft: 'Draft', candidate: 'Pending release', approved: 'Approved', released: 'Released', rolled_back: 'Rolled back' }


/* 权限角色选项（成员/只读/管理员）。原来它躺在 client.src.js 里没人用，
   而 governance.js 里到处用它 —— 于是「权限与审计」整页 ReferenceError。 */
export const ACCESS_ROLE_OPTIONS = [
  { id: 'admin', label: 'Admin', hint: 'Can change settings, delete data and publish releases' },
  { id: 'member', label: 'Member', hint: 'Can create and move cards, comment and run test cases' },
  { id: 'viewer', label: 'Read-only', hint: 'View only, no changes' },
]


/* STRATEGIES / ROUTE_LABEL 原来在 client.src.js 里没人引用，而 governance.js 里到处裸用
   （都报过 ReferenceError）。搬到这里当唯一真源。 */
    export const STRATEGIES = [
      { id: 'round_robin', label: 'Round-robin: the least-loaded expert gets it' },
      { id: 'best_match', label: 'Best match: domain / role slot / skill' },
      { id: 'lead', label: 'Team lead assigns' },
    ]

    export const ROUTE_LABEL = {
      '/config': 'Change settings',
      '/task/create': 'Create card',
      '/task/update': 'Edit card',
      '/task/delete': 'Delete card (disabled: cancel instead)',
      '/task/block': 'Mark blocked',
      '/task/unblock': 'Unblock',
      '/task/comment': 'Comment',
      '/task/artifact': 'Register deliverable',
      '/task/artifact/sync': 'Archive deliverable',
      '/task/checklist': 'Tick acceptance checklist',
      '/task/case': 'Register test case',
      '/task/case/run': 'Run API test case',
      '/task/coding': 'Register AI Coding',
      '/task/worktree': 'Worktree operation',
      '/mention': 'Mention to dispatch',
      '/agents/run': 'Manual dispatch',
      '/agents/stop': 'Stop dispatch',
      '/experts/save': 'Save expert',
      '/experts/delete': 'Delete expert',
      '/teams/save': 'Save team',
      '/teams/delete': 'Delete team',
      '/skills/save': 'Save skill',
      '/skills/delete': 'Delete skill',
      '/projects/save': 'Save project',
      '/projects/delete': 'Delete project',
      '/release/save': 'Save release',
      '/release/publish': 'Publish release',
      '/release/rollback': 'Roll back release',
      '/release/approve': 'Approve release',
      '/requirement/save': 'Save requirement',
      '/requirement/delete': 'Delete requirement',
      '/access/save': 'Change member permissions',
      '/access/delete': 'Delete member',
      '/audit/clear': 'Clear audit log',
      '/market/install': 'Install plugin',
      '/market/uninstall': 'Uninstall plugin',
    }
