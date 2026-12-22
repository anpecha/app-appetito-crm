/**
 * Merge profiles + subscriptions + plans for the admin user list.
 *
 * There is no FK between `profiles` and `subscriptions` (both point
 * at `auth.users`), so PostgREST cannot embed one in the other —
 * the previous `subscription:subscriptions(*, plan:plans(*))` embed
 * always errored and the route returned `{ users: null }`
 * (BUG-010). The route now runs three plain queries and merges
 * here by `user_id` / `plan_id`, preserving the response shape the
 * admin page already consumes:
 *   { ...profile, subscription: { ...subscription, plan } | null }
 */
export interface AdminProfileRow {
  user_id: string
  [key: string]: unknown
}

export interface AdminSubscriptionRow {
  user_id: string
  plan_id: string
  [key: string]: unknown
}

export interface AdminPlanRow {
  id: string
  [key: string]: unknown
}

export function mergeAdminUsers(
  profiles: AdminProfileRow[],
  subscriptions: AdminSubscriptionRow[],
  plans: AdminPlanRow[],
) {
  const planById = new Map(plans.map((plan) => [plan.id, plan]))
  const subscriptionByUserId = new Map(
    subscriptions.map((subscription) => [subscription.user_id, subscription]),
  )

  return profiles.map((profile) => {
    const subscription = subscriptionByUserId.get(profile.user_id)
    return {
      ...profile,
      subscription: subscription
        ? {
            ...subscription,
            plan: planById.get(subscription.plan_id) ?? null,
          }
        : null,
    }
  })
}
