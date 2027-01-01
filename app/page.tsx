import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { App } from '../components/App.tsx'
import { fixtureSchema, type Fixture } from '../lib/contract.ts'
import { SCENARIOS } from '../lib/scenarios.ts'

export const dynamic = 'force-static'

/** Recorded model runs are baked into the page at build time, so the first view needs no requests. */
export default function Page() {
  const fixtures: Record<string, Fixture> = {}
  for (const { id } of SCENARIOS) {
    const file = join(process.cwd(), 'fixtures', `${id}.json`)
    fixtures[id] = fixtureSchema.parse(JSON.parse(readFileSync(file, 'utf8')))
  }
  return <App fixtures={fixtures} />
}
