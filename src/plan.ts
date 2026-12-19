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

// shortcut: no prices are shown until payments exist (checklist #26); bring offers back with the payment work.
