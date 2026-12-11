import assert from 'node:assert/strict'
import test from 'node:test'
import { resizeFromCorner } from '../extension/unas/src/shell/windows/windowGeometry.ts'

const window = { x: 100, y: 90, width: 900, height: 600 }
const viewport = { width: 1300, height: 800 }

test('resizing at each corner keeps the opposite corner anchored', () => {
  assert.deepEqual(resizeFromCorner(window, viewport, 'nw', 30, 20), { x: 130, y: 110, width: 870, height: 580 })
  assert.deepEqual(resizeFromCorner(window, viewport, 'ne', 30, 20), { x: 100, y: 110, width: 930, height: 580 })
  assert.deepEqual(resizeFromCorner(window, viewport, 'sw', 30, 20), { x: 130, y: 90, width: 870, height: 620 })
  assert.deepEqual(resizeFromCorner(window, viewport, 'se', 30, 20), { x: 100, y: 90, width: 930, height: 620 })
})

test('corner resizing respects minimum dimensions and available desktop space', () => {
  assert.deepEqual(resizeFromCorner(window, viewport, 'nw', 900, 600), { x: 240, y: 370, width: 760, height: 320 })
  assert.deepEqual(resizeFromCorner(window, viewport, 'se', 900, 600), { x: 100, y: 90, width: 1200, height: 710 })
  assert.deepEqual(resizeFromCorner(window, viewport, 'nw', -900, -600), { x: 0, y: 0, width: 1000, height: 690 })
})
