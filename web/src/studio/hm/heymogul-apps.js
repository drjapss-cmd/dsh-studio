/* HEYMOGUL APPS — the individual apps of the owner's OTHER HeyMogul demo site (port 8081).
   Read from the HeyMogul UI app registry (heymogul-ui/src/app-registry.ts, 16 apps) and the owner's
   App Directory reference. These are NOT DSH host plugins and NOT a second installed list: they live
   on the HeyMogul demo site. "Open" launches that app's own URL in a new browser tab (you may be asked
   to sign in there). They are never shown as installed in this DSH host and never touch the host
   registry or its lifecycle (install / enable / disable / update stay in the host Plugins page).

   URL shape (HeyMogul candidate: /w/:ws/l/:loc/apps/:appKey[/route], and the registry's defaultPath is
   the canonical sub-path): `${origin}/w/${workspaceId}/l/${locationId}/apps/${app.path}`.
   The scope ids are the HeyMogul demo workspace/location from the owner's link; change them here when
   the demo site's workspace changes. */

export const HEYMOGUL_DEMO_ORIGIN = 'http://100.75.182.38:8081'
export const HEYMOGUL_DEMO_SCOPE = Object.freeze({
  workspaceId: 'da3a1bbf-4714-438e-9542-078fbc4966ed',
  locationId: '3743254b-8019-4745-b88f-00a49cb3216f',
})
export const HEYMOGUL_APPS_NOTE = 'Your apps from the HeyMogul demo site (a different site). Open launches that app in a new browser tab — sign in there if asked. They are not installed in this DSH host.'

/** Demo metadata (type/category/description) follows the owner's App Directory reference; `path` is the site's canonical defaultPath. */
export const HEYMOGUL_APPS = Object.freeze([
  Object.freeze({ id: 'credentialing', title: 'Mogul Credentialing', type: 'ADDON', category: 'Compliance', description: 'Provider credentialing and privileging', path: 'credentialing/command-center' }),
  Object.freeze({ id: 'quality', title: 'Mogul Quality, Safety & Risk', type: 'ADDON', category: 'Quality', description: 'Comprehensive quality improvement and risk management', path: 'quality/dashboard' }),
  Object.freeze({ id: 'crm', title: 'Mogul CRM', type: 'ADDON', category: 'CRM', description: 'Customer and referral relationship management', path: 'crm/dashboard' }),
  Object.freeze({ id: 'emr', title: 'Mogul EMR', type: 'ADDON', category: 'Clinical', description: 'Electronic medical records', path: 'emr/dashboard' }),
  Object.freeze({ id: 'hr', title: 'Mogul HR', type: 'CORE', category: 'HR', description: 'HR management system for staff and employees', path: 'hr/dashboard' }),
  Object.freeze({ id: 'compliance', title: 'Mogul Compliance', type: 'ADDON', category: 'Compliance', description: 'Healthcare compliance and audit management', path: 'compliance' }),
  Object.freeze({ id: 'facilities', title: 'Mogul Facilities', type: 'ADDON', category: 'Operations', description: 'Facility operations and maintenance', path: 'facility-management' }),
  Object.freeze({ id: 'recruiting', title: 'Mogul Recruiting', type: 'ADDON', category: 'HR', description: 'Recruiting and candidate pipeline', path: 'recruiting/candidates' }),
  Object.freeze({ id: 'training', title: 'Mogul Training', type: 'ADDON', category: 'HR', description: 'Training and education', path: 'training' }),
  Object.freeze({ id: 'marketing', title: 'Marketing', type: 'ADDON', category: 'Marketing', description: 'Marketing operations', path: 'marketing' }),
  Object.freeze({ id: 'billing-revenue-cycle', title: 'Mogul Billing & Revenue Cycle', type: 'ADDON', category: 'Operations', description: 'Billing and revenue cycle management', path: 'billing' }),
  Object.freeze({ id: 'procurement', title: 'Procurement', type: 'ADDON', category: 'Operations', description: 'Supply chain management, purchase orders, and inventory control', path: 'procurement/dashboard' }),
  Object.freeze({ id: 'creator-studio', title: 'Mogul Creator Studio', type: 'ADDON', category: 'Marketing', description: 'Content production system — record, script, review, publish', path: 'creator-studio/dashboard' }),
  Object.freeze({ id: 'blueprints', title: 'Blueprints', type: 'ADDON', category: 'Operations', description: 'Blueprints and workflow building', path: 'blueprints/manager' }),
  Object.freeze({ id: 'acos-command-center', title: 'Hey Mogul Command Center', type: 'ADDON', category: 'Operations', description: 'ACOS dogfood command center: kits, company DNA, and Ask MOGUL', path: 'acos-command-center' }),
  Object.freeze({ id: 'revenue-console', title: 'Revenue Console', type: 'ADDON', category: 'Operations', description: 'Revenue console', path: 'revenue-console/accounts' }),
])

/** The individual app's own URL on the HeyMogul site (new browser tab target). */
export function heymogulAppUrl(app, scope = HEYMOGUL_DEMO_SCOPE) {
  const path = String(app?.path ?? '').replace(/^\/+|\/+$/g, '')
  return `${HEYMOGUL_DEMO_ORIGIN}/w/${scope.workspaceId}/l/${scope.locationId}/apps/${path}`
}
