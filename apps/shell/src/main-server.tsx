import { render } from 'preact'
import { App } from './app.tsx'
import { httpClient } from './client.ts'
declare const __VERSION__: string
render(<App client={httpClient(__VERSION__)} />, document.getElementById('app')!)
