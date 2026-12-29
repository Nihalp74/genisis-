import type { Progress } from '@genesis/kernel'
import type { AppName } from '@genesis/host'
import type { Shell } from '../app.tsx'
import { Beads, Icon, when } from '../parts.tsx'

const NEXT: Record<Progress['stage'], { app: AppName; label: string }> = {
  collected: { app: 'hero', label: 'Plan it in HERO' }, planned: { app: 'hero', label: 'Review the plan' },
  underway: { app: 'board', label: 'Open the board' }, complete: { app: 'atlas', label: 'Look back in Atlas' },
}

export function Home({ shell }: { shell: Shell }) {
  const { cards, go } = shell
  if (!cards.length && !shell.canWrite) return <section class="empty"><h1>No projects yet</h1><p>Projects that others add to “{shell.workspace.name}” will show here.</p></section>
  if (!cards.length) return (
    <section class="welcome">
      <div>
        <h1>Turn a conversation into finished work</h1>
        <p>Paste a chat or some notes. Genesis finds the tasks in it, and each task stays tied to the words it came from.</p>
        <p class="actions">
          <button type="button" class="primary" onClick={() => go({ app: 'collect', projectId: null, taskId: null })}>Collect a conversation</button>
          <button type="button" onClick={() => go({ app: 'copies' })}>Restore a copy</button>
        </p>
      </div>
      <figure aria-label="Example: two messages, each tied to the task that came from it">
        <blockquote>We need to build flashcards for the vowels, starting with അ and ആ.</blockquote>
        <p>Build flashcards for the vowels</p>
        <blockquote>Let’s add a sound clip to every card.</blockquote>
        <p>Add a sound clip to every card</p>
      </figure>
    </section>
  )
  return (
    <section>
      <div class="heading"><h1>Projects</h1>{shell.canWrite && <button type="button" class="home-add" onClick={() => go({ app: 'collect', projectId: null, taskId: null })}><Icon name="plus" />Add a conversation or note</button>}</div>
      <ul class="projects">
        {cards.map((c, i) => {
          const n = NEXT[c.progress.stage]
          return (
            <li key={c.id} class={i === 0 ? 'latest' : undefined}>
              <div><h2>{c.title}</h2><p class="quiet">{c.sample && 'Sample. '}Last changed {when(c.updatedAt)}</p>{c.next && <p class="next"><b>Next</b> {c.next}</p>}</div>
              <Beads progress={c.progress} />
              <button type="button" class={i === 0 ? 'primary' : undefined} onClick={() => go({ app: n.app, projectId: c.id, taskId: null })} aria-label={`${n.label}: ${c.title}`}>{n.label}</button>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
