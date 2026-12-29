import { render } from 'preact'
import { createHost } from '@genesis/host'
import { IndexedDbRegistry } from '@genesis/storage/indexeddb'
import { App } from './app.tsx'
import { localClient } from './client.ts'
declare const __VERSION__: string

const root = document.getElementById('app')!
try {
  const registry = await IndexedDbRegistry.open()
  // Ask the browser not to clear this data when space runs low. It may say no, and Genesis still works.
  void navigator.storage?.persist?.().catch(() => false)
  render(<App client={localClient(createHost(registry, __VERSION__), __VERSION__)} />, root)
} catch {
  render(<main class="fail"><h1>Genesis cannot save here</h1><p>This browser is blocking storage, so your work would be lost. Leave private browsing, or allow site data, then reload.</p></main>, root)
}
