// What each plan allows. Feature code asks currentPlan() and never checks a plan by name,
// so adding a paid plan means adding an entry here and changing currentPlan(), nothing else.
export type Plan = {
  id: string
  name: string
  workers: number // agents that may run in parallel
  team: boolean // team workspace
  teamMembers: number
  teamTasks: number // open tasks in a team workspace
}
export const plans = {
  beta: {
    id: 'beta',
    name: 'Free beta',
    workers: 4,
    team: true,
    teamMembers: 25,
    teamTasks: 40,
  },
} satisfies Record<string, Plan>
// shortcut: every install is on the free beta; read the user's plan here once paid plans exist.
export const currentPlan = (): Plan => plans.beta

export type PlanOffer = {
  name: string
  price: number
  regularPrice?: number
  summary: string
  features: readonly string[]
}

export const planOffers: readonly PlanOffer[] = [
  {
    name: 'Free',
    price: 0,
    summary: 'Start with one worker',
    features: [
      '10 new runs a month',
      'One worker at a time',
      'Worktrees, diffs and history',
      'Finish or resume existing runs after the limit',
    ],
  },
  {
    name: 'Pro',
    price: 9,
    regularPrice: 19,
    summary: 'Run more work in parallel',
    features: [
      'Everything in Free',
      'No Medusa run cap',
      'Up to four workers at once',
      'Android controls on the same network',
    ],
  },
  {
    name: 'Max',
    price: 19,
    regularPrice: 29,
    summary: 'Spend less time watching runs',
    features: [
      'Everything in Pro',
      'Start the next job automatically',
      'Reuse run templates',
      'Retry failed steps',
    ],
  },
  {
    name: 'Team',
    price: 49,
    regularPrice: 54,
    summary: 'Approve work and control spending',
    features: [
      'Owner approvals and per-member usage controls',
      'Shared project instructions and review queue',
      'Everything in Max',
      'Up to 5 seats · $9.80 each at five',
    ],
  },
]
