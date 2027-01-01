import { test } from 'node:test'
import { fuzz } from './fuzz.ts'

// Split by seed so that node --test runs the parts in parallel.
test('matches the oracle on random cases, seed 4', () => fuzz(4 * 104729 + 7, 600))
