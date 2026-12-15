import React, { useState, useRef } from 'react'
import {
  X,
  ArrowUp,
  ShieldCheck,
  CircleAlert,
} from 'lucide-react'
import { useMotion, enter, leave, ms } from './motion'
import {
  providers,
  reasonUnavailable,
  modelKey,
  tests,
  type State,
  type Settings,
  type Profile,
  type Provider,
} from './types'
import { currentPlan } from './plan'
import type { Send } from './navigation'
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
      onCancel={close}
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
  const ref = useRef<HTMLElement>(null)
  useMotion(
    ref,
    // Side sheets slide in from the right; below 681 px they are bottom sheets and rise like the others.
    (el) =>
      enter(
        el,
        side && matchMedia('(min-width: 681px)').matches
          ? { x: 24, y: 0, duration: ms.sheet }
          : { scale: 0.97, y: 12, duration: ms.sheet },
      ),
    [],
  )
  return (
    <div
      className={'overlay' + (side ? ' side' : '')}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <section ref={ref} className="modal">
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
          {providers.map((n) => (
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
          <label className="row">
            <input
              type="checkbox"
              checked={editing.allowUnknown}
              onChange={(e) => edit({ ...editing, allowUnknown: e.target.checked })}
            />
            Allow dispatch with unknown usage
          </label>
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
              <p>{state.root || 'Choose a repository to save project defaults.'}</p>
              <b>Allowed profiles</b>
              {state.profiles
                .filter((p) => !p.monitor)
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
                    .filter((p) => form.enabled.includes(p.id) && !p.monitor)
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
