import { atom, read, update } from 'claude-code'
import type { CommandInfo, EngineInterface, Register } from 'claude-code'

import type {
  Progress,
  SkillNote,
  SkillNotes,
  Workflow,
  WorkflowStep,
} from '../types'

const PANE = 'skill-panel'
const TITLE = 'Skill 工作流'
const NOTES_KEY = 'notes'
const WORKFLOWS_KEY = 'workflows'
const PROGRESS_KEY = 'progress'

const notes = atom({ plugin: 'skill-panel', key: 'notes' } as const, {}, {
  shape: 'notes-1',
})
const workflows = atom({ plugin: 'skill-panel', key: 'workflows' } as const, [], {
  shape: 'workflows-1',
})
const progress = atom({ plugin: 'skill-panel', key: 'progress' } as const, {}, {
  shape: 'progress-1',
})
const openCats = atom({ plugin: 'skill-panel', key: 'open' } as const, [])
const selected = atom({ plugin: 'skill-panel', key: 'selected' } as const, null)
const query = atom({ plugin: 'skill-panel', key: 'query' } as const, '')
const view = atom({ plugin: 'skill-panel', key: 'view' } as const, 'workflows')
const active = atom({ plugin: 'skill-panel', key: 'active' } as const, null)
const mode = atom({ plugin: 'skill-panel', key: 'mode' } as const, 'run')
const wfQuery = atom({ plugin: 'skill-panel', key: 'wfQuery' } as const, '')
const confirmDelete = atom(
  { plugin: 'skill-panel', key: 'confirmDelete' } as const,
  null,
)

const BUILTIN = '內建指令'

function defaultCategory(c: CommandInfo): string {
  const i = c.name.indexOf(':')
  if (i > 0) return c.name.slice(0, i)
  if (c.source === 'user') return '個人 skill'
  if (c.source === 'mcp') return 'MCP'
  if (c.source === 'builtin') return BUILTIN
  return c.plugin ?? '外掛'
}

function cut(text: string, n: number): string {
  const one = text.replace(/\s+/g, ' ').trim()
  return one.length > n ? one.slice(0, Math.max(1, n - 1)) + '…' : one
}

async function newId($: EngineInterface): Promise<string> {
  const now = await $.clock.now()
  return `${now.toString(36)}${Math.random().toString(36).slice(2, 6)}`
}

async function saveNote(
  $: EngineInterface,
  name: string,
  patch: Partial<SkillNote>,
) {
  const next = await update($, notes, all => {
    const merged: SkillNote = { ...(all[name] ?? {}), ...patch }
    if (!merged.desc) delete merged.desc
    if (!merged.cat) delete merged.cat
    const copy: SkillNotes = { ...all }
    if (merged.desc || merged.cat) copy[name] = merged
    else delete copy[name]
    return copy
  })
  await $.store.set(NOTES_KEY, next)
}

async function saveWorkflows(
  $: EngineInterface,
  fn: (list: Workflow[]) => Workflow[],
) {
  const next = await update($, workflows, fn)
  await $.store.set(WORKFLOWS_KEY, next)
}

async function saveProgress($: EngineInterface, fn: (p: Progress) => Progress) {
  const next = await update($, progress, fn)
  await $.store.set(PROGRESS_KEY, next)
}

function editSteps(
  $: EngineInterface,
  wfId: string,
  fn: (steps: WorkflowStep[]) => WorkflowStep[],
) {
  return saveWorkflows($, list =>
    list.map(w => (w.id === wfId ? { ...w, steps: fn(w.steps) } : w)),
  )
}

function move<T>(list: T[], from: number, to: number): T[] {
  if (to < 0 || to >= list.length) return list
  const copy = [...list]
  const [one] = copy.splice(from, 1) as [T]
  copy.splice(to, 0, one)
  return copy
}

type Pick = { cmd: CommandInfo; why: string }

/**
 * Commands to suggest for the next step of `wf`: what follows its last step in
 * the person's other workflows, what they use often, and the last step's
 * category. Steps already in `wf` are left out.
 */
function recommend(
  wf: Workflow,
  all: Workflow[],
  commands: CommandInfo[],
  catOf: (c: CommandInfo) => string,
): Pick[] {
  const byName = new Map(commands.map(c => [c.name, c]))
  const used = new Set(wf.steps.map(s => s.command))
  const last = wf.steps[wf.steps.length - 1]?.command
  const score = new Map<string, { n: number; why: string }>()
  const add = (name: string, n: number, why: string) => {
    if (used.has(name) || !byName.has(name)) return
    const was = score.get(name)
    if (!was) score.set(name, { n, why })
    else score.set(name, { n: was.n + n, why: was.n >= n ? was.why : why })
  }

  for (const other of all) {
    if (other.id === wf.id) continue
    other.steps.forEach((s, i) => {
      add(s.command, 1, '你常用')
      const after = other.steps[i + 1]
      if (last && s.command === last && after) {
        add(after.command, 4, `常接在 /${last} 後`)
      }
    })
  }

  const lastCmd = last ? byName.get(last) : undefined
  if (lastCmd) {
    const cat = catOf(lastCmd)
    if (cat !== BUILTIN) {
      for (const c of commands) {
        if (catOf(c) === cat) add(c.name, 1, `同分類 ${cat}`)
      }
    }
  }

  return [...score.entries()]
    .sort((a, b) => b[1].n - a[1].n || a[0].localeCompare(b[0]))
    .slice(0, 6)
    .map(([name, s]) => ({ cmd: byName.get(name)!, why: s.why }))
}

function search(
  q: string,
  commands: CommandInfo[],
  descOf: (c: CommandInfo) => string,
  catOf: (c: CommandInfo) => string,
): CommandInfo[] {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean)
  const scored: { c: CommandInfo; n: number }[] = []
  for (const c of commands) {
    const name = c.name.toLowerCase()
    const text = `${name} ${descOf(c).toLowerCase()} ${catOf(c).toLowerCase()}`
    if (!words.every(w => text.includes(w))) continue
    let n = 0
    for (const w of words) {
      if (name === w) n += 10
      else if (name.startsWith(w) || name.includes(`:${w}`)) n += 5
      else if (name.includes(w)) n += 3
      else n += 1
    }
    if (c.source === 'builtin') n -= 1
    scored.push({ c, n })
  }
  return scored
    .sort((a, b) => b.n - a.n || a.c.name.localeCompare(b.c.name))
    .slice(0, 10)
    .map(s => s.c)
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const stored = (await $.store.get(NOTES_KEY)) as SkillNotes | undefined
    if (stored && typeof stored === 'object') {
      await update($, notes, () => stored)
    }
    const wfs = (await $.store.get(WORKFLOWS_KEY)) as Workflow[] | undefined
    if (Array.isArray(wfs)) await update($, workflows, () => wfs)
    const prog = (await $.store.get(PROGRESS_KEY)) as Progress | undefined
    if (prog && typeof prog === 'object') await update($, progress, () => prog)

    await $.command.register({
      name: 'skill-panel',
      description: '開啟 Skill 工作流面板；可接工作流名稱直接打開它',
      argumentHint: '[工作流名稱]',
    })
    await $.command.register({
      name: 'skill-panel-check',
      description: '檢查 skill-panel 看得到哪些指令',
      argumentHint: '[名稱片段]',
      isHidden: true,
    })
    void $.ui.open({ id: PANE, title: TITLE })

    return next(e)
  })

  on('command.run', { command: 'skill-panel-check' }, async ($, e) => {
    const all = await $.command.list()
    const q = e.args.trim().toLowerCase()
    const hits = all.filter(c => !q || c.name.toLowerCase().includes(q))
    const bySource: Record<string, number> = {}
    for (const c of all) bySource[c.source] = (bySource[c.source] ?? 0) + 1
    return {
      text: [
        `command.list 共 ${all.length} 個：${JSON.stringify(bySource)}`,
        `符合「${q}」：${hits.map(c => `${c.name}(${c.source})`).join(', ') || '無'}`,
      ].join('\n'),
    }
  })

  on('command.run', { command: 'skill-panel' }, async ($, e) => {
    const want = e.args.trim()
    if (want) {
      const list = await read($, workflows)
      const hit =
        list.find(w => w.name === want) ??
        list.find(w => w.name.toLowerCase().includes(want.toLowerCase()))
      if (hit) {
        await update($, view, () => 'workflows')
        await update($, active, () => hit.id)
        await update($, mode, () => 'run')
        await $.ui.open({ id: PANE, title: TITLE })
        return { text: `已打開工作流「${hit.name}」。` }
      }
      await $.ui.open({ id: PANE, title: TITLE })
      return { text: `找不到名為「${want}」的工作流，已打開面板。` }
    }
    await $.ui.open({ id: PANE, title: TITLE })

    return { text: 'Skill 工作流面板已開啟。' }
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button, Input, Progress } = $.ui.resolve(e)
    const commands = await $.command.list()
    const myNotes = await read($, notes)
    const width = Math.max(24, (e.props.bodyColumns ?? 40) - 6)
    const currentView = await read($, view)

    const descOf = (c: CommandInfo) => myNotes[c.name]?.desc ?? c.description
    const catOf = (c: CommandInfo) => myNotes[c.name]?.cat ?? defaultCategory(c)
    const byName = new Map(commands.map(c => [c.name, c]))

    // ---------- 共用小元件 ----------
    const chip = (text: string, color: string = 'suggestion') => (
      <Text size="caption" weight="medium" color={color}>
        {text}
      </Text>
    )
    const sectionTitle = (text: string, extra?: string) => (
      <Box flexDirection="row" gap="xs" marginTop="md" marginBottom="xs">
        <Text size="footnote" weight="semibold" color="subtle">
          {text}
        </Text>
        {extra ? (
          <Text size="footnote" color="subtle">
            · {extra}
          </Text>
        ) : null}
      </Box>
    )
    const muted = (text: string) => (
      <Text size="footnote" color="subtle">
        {text}
      </Text>
    )

    const header = (
      <Box flexDirection="column" marginBottom="sm">
        <Text size="title" weight="bold">
          Skill 工作流
        </Text>
        {muted('把常用的指令串成步驟，用的時候照著勾，不漏任何一步')}
        <Box flexDirection="row" gap="xs" marginTop="sm">
          <Button
            key="tab:workflows"
            label="工作流"
            variant={currentView === 'workflows' ? 'primary' : 'secondary'}
            onPress={() => update($, view, () => 'workflows')}
          />
          <Button
            key="tab:skills"
            label={`指令總覽 ${commands.length}`}
            variant={currentView === 'skills' ? 'primary' : 'secondary'}
            onPress={() => update($, view, () => 'skills')}
          />
        </Box>
      </Box>
    )

    // ---------- 指令總覽 ----------
    const skillsView = async () => {
      const opened = await read($, openCats)
      const sel = await read($, selected)
      const q = (await read($, query)).trim().toLowerCase()

      const shown = commands.filter(
        c =>
          !q ||
          c.name.toLowerCase().includes(q) ||
          descOf(c).toLowerCase().includes(q) ||
          catOf(c).toLowerCase().includes(q),
      )
      const groups = new Map<string, CommandInfo[]>()
      for (const c of shown) {
        const list = groups.get(catOf(c)) ?? []
        list.push(c)
        groups.set(catOf(c), list)
      }
      const cats = [...groups.keys()].sort((a, b) => {
        if (a === BUILTIN) return 1
        if (b === BUILTIN) return -1
        return a.localeCompare(b)
      })
      const toggle = (cat: string) =>
        update($, openCats, list =>
          list.includes(cat) ? list.filter(x => x !== cat) : [...list, cat],
        )

      return (
        <Box flexDirection="column">
          <Input
            key="search"
            placeholder="🔍 搜尋名稱、說明或分類"
            value={q}
            submitLabel="搜尋"
            onInput={v => update($, query, () => v)}
            onSubmit={v => update($, query, () => v)}
          />
          <Box marginTop="xs">
            {muted(`${shown.length} 個指令 · ${cats.length} 個分類 · 點指令可編輯說明與分類`)}
          </Box>
          {cats.map(cat => {
            const items = (groups.get(cat) ?? []).sort((a, b) =>
              a.name.localeCompare(b.name),
            )
            const isOpen = !!q || opened.includes(cat)
            return (
              <Box
                key={`group:${cat}`}
                flexDirection="column"
                marginTop="sm"
                borderStyle="round"
                borderColor={isOpen ? 'claude' : 'inactive'}
                paddingX="sm"
                paddingY="xs"
                hover={{ borderColor: 'claude' }}
              >
                <Button key={`cat:${cat}`} plain onPress={() => toggle(cat)}>
                  <Text color="subtle">{isOpen ? '▾ ' : '▸ '}</Text>
                  <Text weight="semibold">{cat}</Text>
                  <Text size="caption" color="subtle">
                    {'  '}
                    {items.length}
                  </Text>
                </Button>
                {isOpen && (
                  <Box flexDirection="column" marginTop="xs">
                    {items.map(c => {
                      const note = myNotes[c.name]
                      const isSel = sel === c.name
                      return (
                        <Box
                          key={`row:${c.name}`}
                          flexDirection="column"
                          paddingX="xs"
                          paddingY="xs"
                          borderStyle={isSel ? 'round' : undefined}
                          borderColor={isSel ? 'claude' : undefined}
                          hover={{ backgroundColor: 'subtle' }}
                        >
                          <Button
                            key={`skill:${c.name}`}
                            plain
                            onPress={() =>
                              update($, selected, s => (s === c.name ? null : c.name))
                            }
                          >
                            <Text mono weight="medium" color="claude">
                              /{c.name}
                            </Text>
                            {note?.desc || note?.cat ? (
                              <Text size="caption" color="warning">
                                {'  '}已自訂
                              </Text>
                            ) : (
                              ''
                            )}
                          </Button>
                          {!isSel && muted(cut(descOf(c), width * 2))}
                          {isSel && (
                            <Box flexDirection="column" gap="xs" marginTop="xs">
                              <Input
                                key={`desc:${c.name}`}
                                label="說明"
                                rows={3}
                                value={descOf(c)}
                                submitLabel="儲存"
                                autoFocus
                                onSubmit={v =>
                                  saveNote($, c.name, {
                                    desc:
                                      v.trim() === c.description.trim() ? undefined : v.trim(),
                                  })
                                }
                              />
                              <Input
                                key={`catedit:${c.name}`}
                                label="分類"
                                value={catOf(c)}
                                submitLabel="儲存"
                                onSubmit={v =>
                                  saveNote($, c.name, {
                                    cat:
                                      !v.trim() || v.trim() === defaultCategory(c)
                                        ? undefined
                                        : v.trim(),
                                  })
                                }
                              />
                              {note?.desc && muted(`原始說明：${cut(c.description, width * 3)}`)}
                              <Box flexDirection="row" gap="xs">
                                <Button
                                  key={`close:${c.name}`}
                                  label="完成"
                                  variant="primary"
                                  onPress={() => update($, selected, () => null)}
                                />
                                <Button
                                  key={`reset:${c.name}`}
                                  label="還原預設"
                                  onPress={() =>
                                    saveNote($, c.name, { desc: undefined, cat: undefined })
                                  }
                                />
                              </Box>
                            </Box>
                          )}
                        </Box>
                      )
                    })}
                  </Box>
                )}
              </Box>
            )
          })}
        </Box>
      )
    }

    // ---------- 工作流 ----------
    const workflowsView = async () => {
      const list = await read($, workflows)
      const prog = await read($, progress)
      const activeId = await read($, active)
      const wf = list.find(w => w.id === activeId)

      const doneOf = (w: Workflow) => {
        const ids = new Set(prog[w.id] ?? [])
        return w.steps.filter(s => ids.has(s.id)).length
      }

      // ----- 工作流清單 -----
      if (!wf) {
        return (
          <Box flexDirection="column">
            <Box
              flexDirection="column"
              borderStyle="round"
              borderColor="claude"
              paddingX="sm"
              paddingY="sm"
            >
              <Text weight="semibold">＋ 新增工作流</Text>
              <Box marginTop="xs">
                <Input
                  key="newwf"
                  placeholder="例如：設計審查、週報、發 PR 前檢查"
                  submitLabel="建立"
                  onSubmit={async v => {
                    const name = v.trim()
                    if (!name) return
                    const id = await newId($)
                    await saveWorkflows($, l => [...l, { id, name, steps: [] }])
                    await update($, active, () => id)
                    await update($, mode, () => 'edit')
                    await update($, wfQuery, () => '')
                  }}
                />
              </Box>
            </Box>

            {sectionTitle('我的工作流', list.length ? `${list.length} 個` : undefined)}
            {list.length === 0 && (
              <Box borderStyle="round" borderColor="inactive" paddingX="sm" paddingY="sm">
                {muted('還沒有工作流。建立一個，把要依序使用的指令加進去，用的時候逐步勾選。')}
              </Box>
            )}
            <Box flexDirection="column" gap="sm">
              {list.map(w => {
                const done = doneOf(w)
                const total = w.steps.length
                const isFinished = total > 0 && done === total
                return (
                  <Box
                    key={`card:${w.id}`}
                    flexDirection="column"
                    borderStyle="round"
                    borderColor={isFinished ? 'success' : 'inactive'}
                    paddingX="sm"
                    paddingY="sm"
                    hover={{ borderColor: 'claude' }}
                  >
                    <Button
                      key={`wf:${w.id}`}
                      plain
                      onPress={async () => {
                        await update($, active, () => w.id)
                        await update($, mode, () => (w.steps.length ? 'run' : 'edit'))
                        await update($, wfQuery, () => '')
                      }}
                    >
                      <Text size="heading" weight="semibold">
                        {w.name}
                      </Text>
                      <Text size="caption" color={isFinished ? 'success' : 'subtle'}>
                        {'  '}
                        {total === 0
                          ? '尚無步驟'
                          : isFinished
                            ? '✓ 全部完成'
                            : done
                              ? `進行中 ${done}/${total}`
                              : `${total} 步`}
                      </Text>
                    </Button>
                    {total > 0 && (
                      <Box flexDirection="row" flexWrap="wrap" columnGap="sm" marginTop="xs">
                        {w.steps.slice(0, 6).map((s, i) =>
                          chip(`${i + 1}. /${s.command}`, 'subtle'),
                        )}
                        {total > 6 ? chip(`+${total - 6}`, 'subtle') : null}
                      </Box>
                    )}
                    {done > 0 && !isFinished && (
                      <Box marginTop="xs">
                        <Progress
                          label={`${w.name} 進度`}
                          value={done}
                          max={total}
                          valueText={`${done}/${total}`}
                          color="claude"
                        />
                      </Box>
                    )}
                  </Box>
                )
              })}
            </Box>
          </Box>
        )
      }

      // ----- 單一工作流 -----
      const currentMode = await read($, mode)
      const doneIds = new Set(prog[wf.id] ?? [])
      const doneCount = doneOf(wf)
      const total = wf.steps.length
      const nextStep = wf.steps.find(s => !doneIds.has(s.id))

      const top = (
        <Box flexDirection="column" marginBottom="sm">
          <Box flexDirection="row" justifyContent="space-between" alignItems="center">
            <Button
              key="back"
              label="← 所有工作流"
              plain
              onPress={async () => {
                await update($, active, () => null)
                await update($, confirmDelete, () => null)
              }}
            />
            <Button
              key="mode"
              label={currentMode === 'run' ? '✎ 編輯步驟' : '✓ 完成編輯'}
              variant={currentMode === 'edit' ? 'primary' : 'secondary'}
              onPress={() => update($, mode, m => (m === 'run' ? 'edit' : 'run'))}
            />
          </Box>
          <Box marginTop="xs" flexDirection="row" alignItems="center" gap="sm">
            <Text size="title" weight="bold">
              {wf.name}
            </Text>
            {currentMode === 'edit' ? chip('編輯中', 'warning') : null}
          </Box>
          {total > 0 && (
            <Box flexDirection="column" marginTop="xs">
              <Progress
                label="完成進度"
                value={doneCount}
                max={total}
                valueText={
                  doneCount === total ? `全部完成 ${total}/${total}` : `${doneCount}/${total}`
                }
                color={doneCount === total ? 'success' : 'claude'}
              />
            </Box>
          )}
        </Box>
      )

      // ----- 使用模式：勾選清單 -----
      if (currentMode === 'run') {
        const toggleDone = (stepId: string) =>
          saveProgress($, p => {
            const ids = p[wf.id] ?? []
            return {
              ...p,
              [wf.id]: ids.includes(stepId)
                ? ids.filter(x => x !== stepId)
                : [...ids, stepId],
            }
          })
        return (
          <Box flexDirection="column">
            {top}
            {total === 0 && (
              <Box borderStyle="round" borderColor="inactive" paddingX="sm" paddingY="sm">
                {muted('這個工作流還沒有步驟，按「✎ 編輯步驟」加入指令。')}
              </Box>
            )}
            <Box flexDirection="column" gap="sm">
              {wf.steps.map((s, i) => {
                const cmd = byName.get(s.command)
                const isDone = doneIds.has(s.id)
                const isNext = nextStep?.id === s.id
                return (
                  <Box
                    key={`step:${s.id}`}
                    flexDirection="column"
                    borderStyle="round"
                    borderColor={isNext ? 'claude' : isDone ? 'success' : 'inactive'}
                    paddingX="sm"
                    paddingY="sm"
                    hover={{ borderColor: isDone ? 'success' : 'claude' }}
                  >
                    <Button key={`chk:${s.id}`} plain onPress={() => toggleDone(s.id)}>
                      <Text
                        weight="bold"
                        color={isDone ? 'success' : isNext ? 'claude' : 'subtle'}
                      >
                        {isDone ? '✓' : '○'} {String(i + 1).padStart(2, '0')}
                      </Text>
                      <Text
                        mono
                        weight="semibold"
                        color={isDone ? 'subtle' : 'text'}
                        strikethrough={isDone}
                      >
                        {'  '}/{s.command}
                      </Text>
                      {isNext ? (
                        <Text size="caption" weight="semibold" color="claude">
                          {'  '}下一步
                        </Text>
                      ) : (
                        ''
                      )}
                      {!cmd ? (
                        <Text size="caption" color="error">
                          {'  '}找不到此指令
                        </Text>
                      ) : (
                        ''
                      )}
                    </Button>
                    {!isDone && (
                      <Box flexDirection="column" marginTop="xs" paddingLeft="md" gap="xs">
                        {s.note && (
                          <Text color="warning" weight="medium">
                            ⚑ {s.note}
                          </Text>
                        )}
                        {cmd && muted(cut(descOf(cmd), width * 2))}
                        {cmd && (
                          <Box flexDirection="row">
                            <Button
                              key={`run:${s.id}`}
                              label={`▶ 執行 /${s.command}`}
                              variant={isNext ? 'primary' : 'secondary'}
                              onPress={async () => {
                                await $.command.run({ command: s.command })
                              }}
                            />
                          </Box>
                        )}
                      </Box>
                    )}
                    {isDone && s.note && (
                      <Box paddingLeft="md">{muted(`⚑ ${s.note}`)}</Box>
                    )}
                  </Box>
                )
              })}
            </Box>
            {doneCount > 0 && (
              <Box flexDirection="row" marginTop="md">
                <Button
                  key="resetprog"
                  label="↺ 重設勾選"
                  onPress={() => saveProgress($, p => ({ ...p, [wf.id]: [] }))}
                />
              </Box>
            )}
          </Box>
        )
      }

      // ----- 編輯模式 -----
      const q = await read($, wfQuery)
      const isConfirming = (await read($, confirmDelete)) === wf.id
      const addStep = async (name: string) => {
        const id = await newId($)
        await editSteps($, wf.id, steps => [...steps, { id, command: name }])
      }
      const results = q.trim() ? search(q, commands, descOf, catOf) : []
      const picks = q.trim() ? [] : recommend(wf, list, commands, catOf)
      const catChips = [...new Set(commands.map(catOf))]
        .filter(c => c !== BUILTIN)
        .sort((a, b) => a.localeCompare(b))

      const candidate = (c: CommandInfo, why?: string) => (
        <Box
          key={`cand:${c.name}`}
          flexDirection="column"
          paddingX="sm"
          paddingY="xs"
          borderStyle="round"
          borderColor="inactive"
          hover={{ borderColor: 'claude' }}
        >
          <Button key={`add:${c.name}`} plain onPress={() => addStep(c.name)}>
            <Text weight="bold" color="claude">
              ＋{' '}
            </Text>
            <Text mono weight="medium">
              /{c.name}
            </Text>
            <Text size="caption" color={why ? 'success' : 'subtle'}>
              {'  '}
              {why ?? catOf(c)}
            </Text>
          </Button>
          {muted(cut(descOf(c), width * 2))}
        </Box>
      )

      return (
        <Box flexDirection="column">
          {top}
          <Input
            key="wfname"
            label="名稱"
            value={wf.name}
            submitLabel="改名"
            onSubmit={v => {
              const name = v.trim()
              if (!name) return
              return saveWorkflows($, l =>
                l.map(w => (w.id === wf.id ? { ...w, name } : w)),
              )
            }}
          />

          {sectionTitle('步驟', total ? `${total} 步` : undefined)}
          {total === 0 && (
            <Box borderStyle="round" borderColor="inactive" paddingX="sm" paddingY="sm">
              {muted('還沒有步驟，從下方搜尋或推薦加入指令。')}
            </Box>
          )}
          <Box flexDirection="column" gap="xs">
            {wf.steps.map((s, i) => (
              <Box
                key={`edit:${s.id}`}
                flexDirection="column"
                borderStyle="round"
                borderColor="inactive"
                paddingX="sm"
                paddingY="xs"
                hover={{ borderColor: 'claude' }}
              >
                <Box flexDirection="row" justifyContent="space-between" alignItems="center">
                  <Text>
                    <Text weight="bold" color="claude">
                      {String(i + 1).padStart(2, '0')}
                    </Text>
                    <Text mono weight="medium">
                      {'  '}/{s.command}
                    </Text>
                  </Text>
                  <Box flexDirection="row" gap="xs">
                    <Button
                      key={`up:${s.id}`}
                      label="↑"
                      plain
                      onPress={() => editSteps($, wf.id, st => move(st, i, i - 1))}
                    />
                    <Button
                      key={`down:${s.id}`}
                      label="↓"
                      plain
                      onPress={() => editSteps($, wf.id, st => move(st, i, i + 1))}
                    />
                    <Button
                      key={`del:${s.id}`}
                      label="✕"
                      plain
                      onPress={() =>
                        editSteps($, wf.id, st => st.filter(x => x.id !== s.id))
                      }
                    />
                  </Box>
                </Box>
                <Box marginTop="xs">
                  <Input
                    key={`note:${s.id}`}
                    placeholder="⚑ 這一步的提醒：要準備什麼、檢查什麼（Enter 儲存）"
                    value={s.note ?? ''}
                    submitLabel="儲存"
                    onSubmit={v =>
                      editSteps($, wf.id, st =>
                        st.map(x =>
                          x.id === s.id ? { ...x, note: v.trim() || undefined } : x,
                        ),
                      )
                    }
                  />
                </Box>
              </Box>
            ))}
          </Box>

          {sectionTitle('加入指令')}
          <Input
            key="wfsearch"
            placeholder="🔍 搜尋指令名稱、說明或分類"
            value={q}
            submitLabel="搜尋"
            onInput={v => update($, wfQuery, () => v)}
            onSubmit={v => update($, wfQuery, () => v)}
          />
          <Box flexDirection="row" flexWrap="wrap" gap="xs" marginTop="xs">
            {catChips.map(c => (
              <Button
                key={`catchip:${c}`}
                label={c}
                plain
                onPress={() => update($, wfQuery, v => (v === c ? '' : c))}
              />
            ))}
          </Box>

          {q.trim() ? (
            <Box flexDirection="column" gap="xs" marginTop="sm">
              {muted(results.length ? `找到 ${results.length} 個` : '沒有符合的指令。')}
              {results.map(c => candidate(c))}
            </Box>
          ) : (
            <Box flexDirection="column" gap="xs" marginTop="sm">
              <Text size="footnote" weight="semibold" color="success">
                ✦ 推薦
              </Text>
              {picks.length === 0 &&
                muted('目前沒有推薦。建立越多工作流，推薦越準；先用搜尋或上方分類加入。')}
              {picks.map(p => candidate(p.cmd, p.why))}
            </Box>
          )}

          <Box flexDirection="row" gap="xs" marginTop="lg" alignItems="center">
            {!isConfirming ? (
              <Button
                key="delwf"
                label="刪除工作流"
                plain
                onPress={() => update($, confirmDelete, () => wf.id)}
              />
            ) : (
              <Box flexDirection="row" gap="xs" alignItems="center">
                <Text color="error">確定刪除「{wf.name}」？</Text>
                <Button
                  key="delwf-yes"
                  label="確定刪除"
                  variant="primary"
                  onPress={async () => {
                    await saveWorkflows($, l => l.filter(w => w.id !== wf.id))
                    await saveProgress($, p => {
                      const copy = { ...p }
                      delete copy[wf.id]
                      return copy
                    })
                    await update($, confirmDelete, () => null)
                    await update($, active, () => null)
                  }}
                />
                <Button
                  key="delwf-no"
                  label="取消"
                  onPress={() => update($, confirmDelete, () => null)}
                />
              </Box>
            )}
          </Box>
        </Box>
      )
    }

    return (
      <Box flexDirection="column" paddingX="xs">
        {header}
        {currentView === 'skills' ? await skillsView() : await workflowsView()}
      </Box>
    )
  })
}
