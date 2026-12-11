import assert from 'node:assert/strict'
import test from 'node:test'
import { fitWindow, resizeFromCorner } from '../extension/auto-oai/src/shell/windows/windowGeometry.ts'

const window = { x: 100, y: 90, width: 900, height: 600 }
const viewport = { width: 1300, height: 800 }
const dragViewport = { ...viewport, screen: { left: -72, right: 1320, top: -20, bottom: 816 } }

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

test('dragging leaves at least one third visible at all four screen edges', () => {
  assert.deepEqual(fitWindow({ ...window, x: -1200, y: -1000 }, dragViewport), { ...window, x: -672, y: -420 })
  assert.deepEqual(fitWindow({ ...window, x: 1500, y: 1200 }, dragViewport), { ...window, x: 1020, y: 616 })
  assert.deepEqual(fitWindow({ ...window, x: -100 }, dragViewport), { ...window, x: -100 })
})

test('resizing a partly offscreen window preserves its anchored edge and keeps it reachable', () => {
  const left = { ...window, x: -622 }
  const right = { ...window, x: 970 }
  assert.deepEqual(resizeFromCorner(left, dragViewport, 'se', -300, 0), { ...left, width: 825 })
  assert.deepEqual(resizeFromCorner(right, dragViewport, 'nw', 300, 0), { ...right, x: 1045, width: 825 })
  const top = { ...window, y: -370 }
  const bottom = { ...window, y: 566 }
  assert.deepEqual(resizeFromCorner(top, dragViewport, 'se', 0, -300), { ...top, height: 525 })
  assert.deepEqual(resizeFromCorner(bottom, dragViewport, 'nw', 0, 300), { ...bottom, y: 641, height: 525 })
})
