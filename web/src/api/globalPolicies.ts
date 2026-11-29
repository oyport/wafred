import { apiClient } from './client'
import type {
  ApplyInheritRequest,
  ApplyInheritResponse,
  GlobalPoliciesResponse,
  UpdateGlobalPoliciesRequest,
} from './types'

/**
 * Deployment-wide global default policies — `/api/v1/policies/defaults`.
 *
 * Sites with `inherit_global = true` (the default for newly created sites)
 * receive these values transparently in both REST views and gRPC rule bundles.
 */
export const globalPoliciesApi = {
  get: () => apiClient.get<GlobalPoliciesResponse>('/policies/defaults'),

  update: (data: UpdateGlobalPoliciesRequest) =>
    apiClient.put<GlobalPoliciesResponse>('/policies/defaults', data),

  applyInherit: (data: ApplyInheritRequest) =>
    apiClient.post<ApplyInheritResponse>('/policies/apply-inherit', data),
}

export const globalPolicyKeys = {
  all: ['global-policies'] as const,
  defaults: () => ['global-policies', 'defaults'] as const,
}

export default globalPoliciesApi
