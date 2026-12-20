import { expect, it } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { StarPrompt } from '../src/dialogs'
import { firstMerge, repoUrl } from '../src/star'

const run = (id: string, status: string) => ({ id, status }) as any

it('asks when a run the app already knew turns merged', () => {
  expect(firstMerge([run('a', 'ready')], [run('a', 'merged')])).toBe(true)
})

it('does not ask for history that loads already merged', () => {
  expect(firstMerge(undefined, [run('a', 'merged')])).toBe(false)
  expect(firstMerge([run('a', 'merged')], [run('a', 'merged')])).toBe(false)
  expect(firstMerge([], [run('b', 'merged')])).toBe(false)
})

it('does not ask for cancelled, failed or still-working runs', () => {
  expect(firstMerge([run('a', 'working')], [run('a', 'cancelled')])).toBe(false)
  expect(firstMerge([run('a', 'working')], [run('a', 'ready')])).toBe(false)
})

it('opens the project page over https on github.com', () => {
  expect(new URL(repoUrl).protocol).toBe('https:')
  expect(new URL(repoUrl).host).toBe('github.com')
})

it('the prompt names what it asks and offers both answers', () => {
  const html = renderToStaticMarkup(createElement(StarPrompt, { star: () => {}, close: () => {} }))
  expect(html).toContain('role="status"')
  expect(html).toContain('Star on GitHub')
  expect(html).toContain('Not now')
})
