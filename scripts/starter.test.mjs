import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'

function runNode(args, cwd) {
  const env = { ...process.env }
  delete env.NODE_TEST_CONTEXT
  delete env.FORCE_COLOR
  const res = spawnSync(process.execPath, args, { cwd, env, encoding: 'utf8', timeout: 30000 })
  assert.ifError(res.error)
  assert.equal(res.signal, null)
  return {
    status: res.status,
    stdout: res.stdout ?? '',
    stderr: res.stderr ?? '',
    output: `${res.stdout ?? ''}\n${res.stderr ?? ''}`,
  }
}

function assertCheckFailsEmptyMessage(cwd) {
  const res = runNode(['check.mjs'], cwd)
  assert.notEqual(res.status, 0)
  assert.match(res.stdout, /Empty cart: ""/)
  assert.match(res.stderr, /ERR_ASSERTION/)
  assert.match(res.stderr, /The empty cart needs a message\./)
}

test('empty-cart sample reproduces missing message, passes with fix + regression test, and fails on restore', async (t) => {
  const sourceDir = path.join(process.cwd(), 'examples', 'empty-cart')
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'empty-cart-'))

  try {
    fs.cpSync(sourceDir, tempDir, { recursive: true })
    const cartFile = path.join(tempDir, 'cart.mjs')
    const testFile = path.join(tempDir, 'cart.test.mjs')
    const originalCart = fs.readFileSync(cartFile, 'utf8')
    const originalTest = fs.readFileSync(testFile, 'utf8')

    await t.test('baseline passes node --test and fails node check.mjs', () => {
      const testRes = runNode(['--test', '--test-reporter=tap'], tempDir)
      assert.equal(testRes.status, 0, testRes.output)
      assert.match(testRes.output, /lists items in the order they were added/)
      assertCheckFailsEmptyMessage(tempDir)
    })

    await t.test('fixture fix and exact regression test make both pass', () => {
      fs.writeFileSync(
        cartFile,
        "export function cartLabel(items) {\n  return items.length === 0 ? 'Your cart is empty.' : items.join(', ')\n}\n",
        'utf8',
      )
      fs.writeFileSync(
        testFile,
        `${originalTest.trimEnd()}\n\ntest('returns empty message when cart has no items', () => {\n  assert.equal(cartLabel([]), 'Your cart is empty.')\n})\n`,
        'utf8',
      )

      const testRes = runNode(['--test', '--test-reporter=tap'], tempDir)
      assert.equal(testRes.status, 0, testRes.output)
      assert.match(testRes.output, /lists items in the order they were added/)
      assert.match(testRes.output, /returns empty message when cart has no items/)

      const checkRes = runNode(['check.mjs'], tempDir)
      assert.equal(checkRes.status, 0, checkRes.output)
      assert.match(checkRes.stdout, /Empty cart: "Your cart is empty\."/)
      assert.match(checkRes.stdout, /Two items: Tea, Coffee/)
      assert.match(checkRes.stdout, /All three cart labels match\./)
    })

    await t.test('restoring buggy function causes both to fail for the missing message', () => {
      fs.writeFileSync(cartFile, originalCart, 'utf8')

      const testRes = runNode(['--test', '--test-reporter=tap'], tempDir)
      assert.notEqual(testRes.status, 0)
      assert.match(testRes.output, /returns empty message when cart has no items/)
      assert.match(testRes.output, /ERR_ASSERTION/)
      assert.match(testRes.output, /Your cart is empty\./)
      assertCheckFailsEmptyMessage(tempDir)
    })
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true, maxRetries: 3 })
  }
})
