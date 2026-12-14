// Shared fixtures for the canonical card contract (HeyMogul parity P02). Deterministic: no clock, no randomness.
import { createHash } from 'node:crypto'

/** A deterministic, valid commit binding: 40 lowercase hex characters, derived from a readable seed (`sha('head-1')`). */
export const sha = seed => createHash('sha1').update(String(seed)).digest('hex')

/** A provider receipt that reviewer memory is disabled at the PROVIDER (the only thing that lets a real review run). Test value, not a real receipt. */
export const providerProof = () => ({ provider_enforced: true, evidence_ref: 'test://provider-memory-receipt', checked_at: 1_765_000_000_000 })

/**
 * Mark every agent profile of a config as having a verified provider receipt, so a test that exercises the review path is not stopped by the
 * (correct) fail-closed rule for unverified reviewers. Tests that exercise the fail-closed rule must NOT call this. Mutates and returns `config`.
 */
export function withProvenReviewers(config) {
  for (const agent of config?.v8?.agents ?? []) agent.memory = { ...(agent.memory ?? {}), enabled: false, proof: providerProof() }
  return config
}
