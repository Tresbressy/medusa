import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cartLabel } from './cart.mjs'

test('lists items in the order they were added', () => {
  assert.equal(cartLabel(['Tea', 'Coffee']), 'Tea, Coffee')
})
