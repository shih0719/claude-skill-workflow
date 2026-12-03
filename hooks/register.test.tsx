import type { CommandInfo } from 'claude-code'
import { expect, test } from 'claude-code/testing'

const PANE = {
  plugin: 'skill-panel',
  component: 'Pane',
  requestId: 'skill-panel',
  props: {
    title: 'Skill 工作流',
    isFocused: false,
    bodyColumns: 60,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 60 },
    view: {},
  },
} as const

const COMMANDS: CommandInfo[] = [
  { name: 'design:ux-copy', description: 'Write UX copy', source: 'plugin' },
  { name: 'design:design-critique', description: 'Critique a design', source: 'plugin' },
  { name: 'pdf', description: 'Work with PDFs', source: 'plugin' },
  { name: 'help', description: 'Show help', source: 'builtin' },
]

function engine(on: any) {
  const saved: Record<string, any> = {}
  const ran: string[] = []
  on('command.list', () => ({ value: COMMANDS }))
  on('clock.now', () => ({ value: Date.now() }))
  on('store.set', (_: unknown, e: any) => {
    saved[e.key] = e.value
    return { value: undefined }
  })
  on('command.run', (_: unknown, e: any) => {
    ran.push(e.command)
    return { text: '' }
  })
  return { saved, ran }
}

test('the overview groups commands and saves an edited description', async ($, on) => {
  const { saved } = engine(on)

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    await ui.press({ key: 'tab:skills' })
    expect((await ui.find({ type: 'Button', key: 'cat:design' })) != null).toBe(true)
    expect((await ui.find({ type: 'Button', key: 'cat:內建指令' })) != null).toBe(true)

    await ui.press({ key: 'cat:design' })
    await ui.press({ key: 'skill:design:ux-copy' })
    await ui.input({ key: 'desc:design:ux-copy', text: '我的說明' })
    expect(saved.notes).toEqual({ 'design:ux-copy': { desc: '我的說明' } })

    await ui.press({ key: 'reset:design:ux-copy' })
    expect(saved.notes).toEqual({})
    await ui.press({ key: 'close:design:ux-copy' })
    await ui.press({ key: 'cat:design' })
    await ui.press({ key: 'tab:workflows' })
    await ui.unmount()
  }
})

test('build a workflow, search, recommend, then check steps off', async ($, on) => {
  const { saved, ran } = engine(on)

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    const before = (saved.workflows ?? []).length

    // First workflow: design-critique then ux-copy.
    await ui.input({ key: 'newwf', text: `A-${surface}` })
    await ui.input({ key: 'wfsearch', text: 'critique', kind: 'change' })
    expect((await ui.find({ type: 'Text', text: /Critique a design/ })) != null).toBe(true)
    await ui.press({ key: 'add:design:design-critique' })
    await ui.input({ key: 'wfsearch', text: 'ux', kind: 'change' })
    await ui.press({ key: 'add:design:ux-copy' })
    await ui.input({ key: 'wfsearch', text: '', kind: 'change' })
    expect(saved.workflows.length).toBe(before + 1)
    const a = saved.workflows[before]
    expect(a.steps.map((s: any) => s.command)).toEqual(['design:design-critique', 'design:ux-copy'])
    await ui.input({ key: `note:${a.steps[0].id}`, text: '先截圖' })
    expect(saved.workflows[before].steps[0].note).toBe('先截圖')
    await ui.press({ key: 'back' })

    // Second workflow: after design-critique, ux-copy is recommended.
    await ui.input({ key: 'newwf', text: `B-${surface}` })
    await ui.input({ key: 'wfsearch', text: 'critique', kind: 'change' })
    await ui.press({ key: 'add:design:design-critique' })
    await ui.input({ key: 'wfsearch', text: '', kind: 'change' })
    expect((await ui.find({ type: 'Text', text: /常接在/ })) != null).toBe(true)
    await ui.press({ key: 'add:design:ux-copy' })

    // Run mode: check the first step, the next is marked.
    await ui.press({ key: 'mode' })
    const b = saved.workflows[before + 1]
    await ui.press({ key: `chk:${b.steps[0].id}` })
    expect(saved.progress[b.id]).toEqual([b.steps[0].id])
    expect((await ui.find({ type: 'Text', text: /下一步/ })) != null).toBe(true)
    await ui.press({ key: `run:${b.steps[1].id}` })
    expect(ran).toContain('design:ux-copy')
    await ui.press({ key: 'resetprog' })
    expect(saved.progress[b.id]).toEqual([])
    await ui.press({ key: 'back' })
    await ui.unmount()
  }
})
