// Settings patches for the integration sections: GitHub, alerts, regulated (PHI) and the v8 registry.
// Extracted from index.js's applyConfig. Runs INSIDE store.mutate on the live config draft.

import { sanitizeProjectFolders } from './domain.js'
import { sanitizeDomains } from './domains.js'
import { sanitizeGithub } from './github.js'
import { sanitizeAlerts } from './alerts.js'
import { sanitizeRegulated } from './regulated.js'
import { sanitizeV8Config } from './v8-contract.js'

export function applyIntegrationsPatch(config, patch) {
  if (patch.domains !== undefined) config.domains = sanitizeDomains(patch.domains)
    if (patch.github !== undefined && typeof patch.github === 'object') {
      const g = patch.github
      const current = config.github
      if (typeof g.apiUrl === 'string') current.apiUrl = g.apiUrl.trim().replace(/\/+$/, '').slice(0, 300)
      // An empty token / secret keeps the stored one; clearToken / clearWebhookSecret revoke it.
      if (typeof g.token === 'string' && g.token.trim().length > 0) current.token = g.token.trim()
      if (g.clearToken === true) current.token = ''
      if (typeof g.webhookSecret === 'string' && g.webhookSecret.trim().length > 0) current.webhookSecret = g.webhookSecret.trim()
      if (g.clearWebhookSecret === true) current.webhookSecret = ''
      if (Array.isArray(g.protectedBranches)) current.protectedBranches = g.protectedBranches
      if (typeof g.syncEnabled === 'boolean') current.syncEnabled = g.syncEnabled
      if (Array.isArray(g.projects)) {
        // Keep stored per-repository secrets when the incoming entry leaves them blank.
        const previous = new Map(current.projects.map(project => [project.id, project]))
        const incoming = g.projects.map(item => {
          const saved = previous.get(String(item?.id ?? ''))
          const deploy = item?.testDeploy ?? {}
          return {
            ...item,
            // An explicit clear wins over "blank keeps the stored value".
            token: g.secretsResolved === true ? String(item?.token ?? '') : (item?.clearToken === true ? '' : (String(item?.token ?? '').trim() || (saved?.token ?? ''))),
            testDeploy: { ...(saved?.testDeploy ?? {}), ...deploy, webhookSecret: g.secretsResolved === true ? String(deploy.webhookSecret ?? '') : (deploy.clearWebhookSecret === true ? '' : (String(deploy.webhookSecret ?? '').trim() || (saved?.testDeploy?.webhookSecret ?? ''))) },
          }
        })
        current.projects = sanitizeGithub({ ...current, projects: incoming }).projects
      }
    }
    if (patch.alerts !== undefined && typeof patch.alerts === 'object') {
      const a2 = patch.alerts
      const previous = new Map(config.alerts.endpoints.map(endpoint => [endpoint.id, endpoint]))
      const next = sanitizeAlerts({
        ...config.alerts,
        ...(typeof a2.enabled === 'boolean' ? { enabled: a2.enabled } : {}),
        ...(typeof a2.baseUrl === 'string' ? { baseUrl: a2.baseUrl } : {}),
        endpoints: Array.isArray(a2.endpoints)
          ? a2.endpoints.map(item => { const saved = previous.get(String(item?.id ?? '')); return { ...item, url: a2.secretsResolved === true ? String(item?.url ?? '') : (item?.clearUrl === true ? '' : (String(item?.url ?? '').trim() || (saved?.url ?? ''))), secret: a2.secretsResolved === true ? String(item?.secret ?? '') : (item?.clearSecret === true ? '' : (String(item?.secret ?? '').trim() || (saved?.secret ?? ''))) } })
          : config.alerts.endpoints,
      })
      if (Number.isFinite(Number(a2.escalateAfter))) next.escalateAfter = Math.max(1, Math.min(Math.round(Number(a2.escalateAfter)), 20))
      else if (config.alerts.escalateAfter !== undefined) next.escalateAfter = config.alerts.escalateAfter
      config.alerts = next
    }
    if (patch.regulated !== undefined && typeof patch.regulated === 'object') config.regulated = sanitizeRegulated({ ...config.regulated, ...patch.regulated })
    if (patch.v8 !== undefined && typeof patch.v8 === 'object') config.v8 = sanitizeV8Config({ ...config.v8, ...patch.v8 })
    if (patch.feishu !== undefined && typeof patch.feishu === 'object') {
      // Only the dormant document-archive options remain.
      const f = patch.feishu
      if (typeof f.driveFolder === 'string') config.feishu.driveFolder = f.driveFolder.trim().slice(0, 200)
      if (typeof f.autoSyncArtifacts === 'boolean') config.feishu.autoSyncArtifacts = f.autoSyncArtifacts
      if (f.projectFolders !== undefined) config.feishu.projectFolders = sanitizeProjectFolders(f.projectFolders)
    }
}
