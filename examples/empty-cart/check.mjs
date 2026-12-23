import assert from 'node:assert/strict'
import { cartLabel } from './cart.mjs'

const empty = cartLabel([])
console.log('Empty cart:', JSON.stringify(empty))
console.log('Two items:', cartLabel(['Tea', 'Coffee']))
assert.equal(empty, 'Your cart is empty.', 'The empty cart needs a message.')
assert.equal(cartLabel(['Tea']), 'Tea')
assert.equal(cartLabel(['Tea', 'Coffee']), 'Tea, Coffee')
console.log('All three cart labels match.')
