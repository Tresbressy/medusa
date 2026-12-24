import React, { useState, useRef } from 'react'
import {
  X,
  ArrowUp,
  ShieldCheck,
  CircleAlert,
} from 'lucide-react'
import { useMotion, enter, leave } from './motion'
import {
  providers,
  offered,
  reasonUnavailable,
  modelKey,
  tests,
  type State,
  type Settings,
  type Profile,
  type Provider,
} from './types'
import { currentPlan } from './plan'
import { canLead, isMore } from './agents'
import type { Send } from './navigation'
import type { Attachment } from './attachments'
export function Layer({ children, close }: { children: React.ReactNode; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  React.useLayoutEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])
  return (
    <dialog
      ref={ref}
      aria-labelledby="sheet-title"
      // The browser would drop it at once; closing it ourselves lets it shrink away.
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      {children}
    </dialog>
  )
}
// A centered dialog for decisions (confirm a run); `side` docks it to the right edge for forms and settings,
// so the page they change stays in view beside it.
export function Modal({
  title,
  close,
  side,
  children,
}: {
  title: string
  close: () => void
  side?: boolean
  children: React.ReactNode
}) {
  return (
    <div
      className={'overlay' + (side ? ' side' : '')}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <section className="modal">
        <div className="line">
          <h2 id="sheet-title">{title}</h2>
          <button aria-label="Close" onClick={close}>
            <X />
          </button>
        </div>
        {children}
      </section>
    </div>
  )
}
// A local datetime-local value, an hour from now on the hour: the input works in the PC's own time.
export const soon = (now = new Date()) => {
  const d = new Date(now)
  d.setHours(d.getHours() + 1, 0, 0, 0)
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
}
// Start the composer's goal at a set time, once or every day. Medusa starts it while it is open.
export function ScheduleForm({ goal, schedule, close }: { goal: string; schedule: (at: number, daily: boolean) => Promise<boolean>; close: () => void }) {
  const [at, setAt] = useState(soon())
  const [daily, setDaily] = useState(false)
  const time = new Date(at).getTime()
  return (
    <Modal title="Schedule this goal" close={close}>
      <p className="scheduled-goal">{goal}</p>
      <label>
        Start at
        <input type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} />
      </label>
      <label className="row">
        <input type="checkbox" checked={daily} onChange={(e) => setDaily(e.target.checked)} />
        Every day
      </label>
      <small>It starts when nothing else is running. Medusa has to be open, in the tray is fine.</small>
      <button className="primary" disabled={!Number.isFinite(time)} onClick={async () => (await schedule(time, daily)) && close()}>
        Schedule
      </button>
    </Modal>
  )
}
export function Toast({ text, close }: { text: string; close: () => void }) {
  const ref = useRef<HTMLButtonElement>(null)
  useMotion(ref, (el) => enter(el, { y: 16 }), [])
  return (
    <button ref={ref} aria-live="assertive" className="error" onClick={() => leave(ref.current, close)}>
      <CircleAlert className="error-icon" />
      <span>{text}</span>
      <X />
    </button>
  )
}
// Asked once, after the first run lands. Either button answers it for good.
export function StarPrompt({ star, close }: { star: () => void; close: () => void }) {
  const ref = useRef<HTMLDivElement>(null)
  useMotion(ref, (el) => enter(el, { y: 16 }), [])
  const done = (then?: () => void) => leave(ref.current, () => (then?.(), close()))
  return (
    <div ref={ref} role="status" className="error star-prompt">
      <span>Your first run is merged. If Medusa helped, a star on GitHub helps other people find it.</span>
      <button className="primary" onClick={() => done(star)}>
        Star on GitHub
      </button>
      <button onClick={() => done()}>Not now</button>
    </div>
  )
}
// Holds unsaved edits; they are dropped when the modal unmounts (Escape or click outside).
export function Draft<T>({
  initial,
  children,
}: {
  initial: T
  children: (v: T, set: (v: T) => void) => React.ReactNode
}) {
  const [value, set] = useState(initial)
  return <>{children(value, set)}</>
}
export function ProfileForm({
  state,
  initial,
  link: linked,
  send,
  close,
}: {
  state: State
  initial: Profile
  link: boolean
  send: Send
  close: () => void
}) {
  const [editing, edit] = useState(initial)
  const [link, bind] = useState(linked)
  const eq = state.probes[editing.provider]
  return (
    <Modal side title={editing.id ? 'Edit ' + editing.provider + ' profile' : 'Add profile'} close={close}>
      <label>
        Provider
        <select
          disabled={!!editing.id}
          value={editing.provider}
          onChange={(e) =>
            edit({ ...editing, provider: e.target.value as Provider, model: '', effort: '' })
          }
        >
          {providers
            .filter((n) => offered(n, state.probes) && (!isMore(n) || state.profiles.some((p) => p.provider === n)))
            .map((n) => (
              <option key={n}>{n}</option>
            ))}
        </select>
      </label>
      <label>
        Profile name
        <input
          value={editing.label}
          placeholder="Personal or work"
          onChange={(e) => edit({ ...editing, label: e.target.value })}
        />
      </label>
      <label>
        Model ID
        <input
          list="models"
          value={editing.model}
          placeholder="Native default"
          onChange={(e) => edit({ ...editing, model: e.target.value })}
        />
        <datalist id="models">
          {eq?.models.map((m) => (
            <option key={m}>{m}</option>
          ))}
        </datalist>
      </label>
      {['Codex', 'Claude Code'].includes(editing.provider) && (
        <label>
          Reasoning effort
          <select
            value={editing.effort || ''}
            onChange={(e) => edit({ ...editing, effort: e.target.value })}
          >
            <option value="">Provider default</option>
            {['low', 'medium', 'high'].map((v) => (
              <option key={v}>{v}</option>
            ))}
          </select>
        </label>
      )}
      <p>
        {eq?.status || 'Not checked'} · {eq?.identity || 'Native identity unavailable'}
      </p>
      {editing.provider !== 'ChatGPT' && (
        <>
          <label className="row">
            <input type="checkbox" checked={link} onChange={(e) => bind(e.target.checked)} />
            Link current native login {eq?.identity ? '' : '(I verified this account)'}
          </label>
          {editing.provider !== 'Claude Code' && (
            <label className="row">
              <input
                type="checkbox"
                checked={editing.allowUnknown}
                onChange={(e) => edit({ ...editing, allowUnknown: e.target.checked })}
              />
              Allow dispatch with unknown usage
            </label>
          )}
          <label className="row">
            <input
              type="checkbox"
              checked={editing.monitor}
              onChange={(e) => edit({ ...editing, monitor: e.target.checked })}
            />
            Monitor only
          </label>
        </>
      )}
      <p>
        Sign in using the native CLI. If identity is unavailable, verify it yourself before each run.
        Settings apply to new runs.
      </p>
      <button
        className="primary wide"
        onClick={async () => {
          if (await send('account', { profile: editing, link })) close()
        }}
      >
        Save profile
      </button>
    </Modal>
  )
}
// Run settings, or with `confirm` the same form as the last step before a run starts.
export function RunForm({
  state,
  cfg,
  goal,
  attachments,
  confirm,
  pending,
  send,
  configure,
  start,
  close,
}: {
  state: State
  cfg: Settings
  goal: string
  attachments: Attachment[]
  confirm: boolean
  pending: string
  send: Send
  configure: (settings?: Settings) => void
  start: (settings: Settings) => Promise<void>
  close: () => void
}) {
  return (
    <Modal side={!confirm} title={confirm ? 'Confirm run' : 'Run settings'} close={close}>
      <Draft initial={cfg}>
        {(form, setForm) => {
          const update = (v: Partial<Settings>) => setForm({ ...form, ...v })
          const eligible = state.profiles.filter(
            (p) =>
              form.enabled.includes(p.id) &&
              !reasonUnavailable(p, state.probes[p.provider], form.reserve),
          )
          return (
            <>
              {confirm && <p className="confirm-goal">{goal}</p>}
              {confirm && attachments.length > 0 && (
                <>
                  <b>Files shared with run agents</b>
                  <ul className="confirmed-attachments">
                    {attachments.map(({ id, name }) => <li key={id}>{name}</li>)}
                  </ul>
                </>
              )}
              <p>{state.root || 'Choose a repository to save project defaults.'}</p>
              <b>Allowed profiles</b>
              {state.profiles
                .filter((p) => !p.monitor && offered(p.provider, state.probes))
                .map((p) => (
                  <label className="row" key={p.id}>
                    <input
                      type="checkbox"
                      checked={form.enabled.includes(p.id)}
                      onChange={(e) =>
                        update({
                          enabled: e.target.checked
                            ? [...form.enabled, p.id]
                            : form.enabled.filter((id) => id !== p.id),
                        })
                      }
                    />
                    {p.provider} · {p.label}{' '}
                    <em>{reasonUnavailable(p, state.probes[p.provider], form.reserve) || 'Ready'}</em>
                  </label>
                ))}
              <label>
                Lead model
                <select value={form.lead} onChange={(e) => update({ lead: e.target.value })}>
                  <option value="">Automatic · planning and review</option>
                  {state.profiles
                    .filter((p) => form.enabled.includes(p.id) && !p.monitor && canLead(p.provider) && offered(p.provider, state.probes))
                    .map((p) => (
                      <option value={p.id} key={p.id}>
                        {modelKey(p)} · {p.label}
                      </option>
                    ))}
                </select>
              </label>
              <div className="pair">
                <label>
                  Max workers
                  <select
                    value={form.parallel}
                    onChange={(e) => update({ parallel: +e.target.value })}
                  >
                    {Array.from({ length: currentPlan().workers }, (_, i) => (
                      <option key={i}>{i + 1}</option>
                    ))}
                  </select>
                </label>
                <label>
                  Quota reserve
                  <select value={form.reserve} onChange={(e) => update({ reserve: +e.target.value })}>
                    {[0, 5, 10, 20].map((n) => (
                      <option key={n} value={n}>
                        {n}%
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <label>
                Integration check
                <select value={form.test} onChange={(e) => update({ test: e.target.value })}>
                  {tests.map((n) => (
                    <option key={n}>{n}</option>
                  ))}
                </select>
              </label>
              {!confirm ? (
                <div className="line">
                  <button
                    className="border"
                    disabled={!state.root}
                    onClick={async () => {
                      if (await send('settings', form)) {
                        configure(undefined)
                        close()
                      }
                    }}
                  >
                    Save as project default
                  </button>
                  <button
                    className="primary"
                    onClick={() => {
                      configure(form)
                      close()
                    }}
                  >
                    Use for next run
                  </button>
                </div>
              ) : (
                <>
                  <p>
                    <ShieldCheck /> Use trusted repositories only. Agents can edit files and run
                    tools. Selected providers receive project content and may bill according to native
                    settings. Worktrees do not isolate system access.
                  </p>
                  <button
                    aria-busy={pending === 'start'}
                    disabled={
                      pending === 'start' ||
                      !eligible.length ||
                      (!!form.lead && !eligible.some((p) => p.id === form.lead))
                    }
                    className="submit wide"
                    onClick={() => start(form)}
                  >
                    {pending === 'start'
                      ? 'Starting run'
                      : eligible.length
                        ? 'Start run'
                        : 'Turn on a ready profile first'}{' '}
                    <ArrowUp />
                  </button>
                </>
              )}
            </>
          )
        }}
      </Draft>
    </Modal>
  )
}

// Every keyboard shortcut on one sheet (Ctrl+/).
export function ShortcutSheet({ close, list }: { close: () => void; list: { keys: string; label: string }[] }) {
  return (
    <Modal title="Keyboard shortcuts" close={close}>
      <dl className="shortcut-list">
        {list.map((s) => (
          <div key={s.keys}>
            <dt>{s.label}</dt>
            <dd>
              {s.keys.split('+').map((k) => (
                <kbd key={k}>{k}</kbd>
              ))}
            </dd>
          </div>
        ))}
      </dl>
    </Modal>
  )
}
