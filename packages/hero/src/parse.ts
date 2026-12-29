import type { Message } from '@genesis/contracts'

export type ParsedMessage = Omit<Message, 'id'>

const INVISIBLE = /[\u200e\u200f\u202a-\u202e\ufeff]/g
// 29/12/2026, 9:48 am - Name: text      and      [29/12/26, 9:48:12 AM] Name: text
const CHAT_EXPORT = /^\[?(\d{1,4}[/.-]\d{1,2}[/.-]\d{1,4},? \d{1,2}:\d{2}(?::\d{2})?(?:[\s\u202f]?[ap]\.?m\.?)?)\]?(?: - |\s)(.*)$/i
const SPEAKER = /^\*{0,2}([\p{L}][\p{L}\p{M}\p{N} .'’()+-]{0,38}?)\*{0,2}:\*{0,2}(?:\s+(.*)|)$/u
/** Words that open a list or a heading far more often than they name a person. */
const NOT_SPEAKERS = new Set(['note', 'notes', 'todo', 'to do', 'task', 'tasks', 'action', 'actions', 'goal', 'goals', 'summary', 'example', 'https', 'http', 'warning', 'tip', 'step', 'steps', 'idea', 'ideas', 'update', 'ps'])

/** Turns pasted text into messages. Text with no speakers becomes one message per paragraph. */
export function parseConversation(raw: string): ParsedMessage[] {
  const lines = raw.replace(/\r\n?/g, '\n').replace(INVISIBLE, '').split('\n')
  const out: ParsedMessage[] = []
  let current: ParsedMessage | null = null
  let sawSpeaker = false
  let blank = true
  const speakerOf = (line: string) => {
    const m = SPEAKER.exec(line)
    return m?.[1] && !NOT_SPEAKERS.has(m[1].trim().toLowerCase()) ? { speaker: m[1].trim(), text: m[2] ?? '' } : null
  }
  for (const line of lines) {
    const stamp = CHAT_EXPORT.exec(line)
    if (stamp) {
      const s = speakerOf(stamp[2] ?? '')
      // A dated line with no speaker is a chat app notice, such as an encryption message.
      if (s) { current = { ...s, sentAt: stamp[1] ?? '' }; out.push(current); sawSpeaker = true } else current = null
      blank = false
      continue
    }
    const s = speakerOf(line.trim())
    if (s) { current = s; out.push(current); sawSpeaker = true; blank = false; continue }
    if (!line.trim()) { blank = true; if (current && sawSpeaker) current.text += '\n'; continue }
    if (!current || (!sawSpeaker && blank)) {
      if (!current && sawSpeaker) continue
      current = { speaker: 'Unnamed', text: line.trim() }
      out.push(current)
    } else current.text += `${current.text && !current.text.endsWith('\n') ? '\n' : ''}${line.trimEnd()}`
    blank = false
  }
  return out.map(m => ({ ...m, text: m.text.trim() })).filter(m => m.text)
}
