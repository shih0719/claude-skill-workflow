export type SkillNote = { desc?: string; cat?: string }
export type SkillNotes = Record<string, SkillNote>

/** One ordered step of a workflow: a slash command and the person's note. */
export type WorkflowStep = { id: string; command: string; note?: string }
export type Workflow = { id: string; name: string; steps: WorkflowStep[] }
/** Per workflow id, the ids of the steps checked off. */
export type Progress = Record<string, string[]>

export type View = 'workflows' | 'skills'
export type Mode = 'run' | 'edit'

declare module 'claude-code' {
  interface PluginState {
    'skill-panel': {
      notes: Shaped<SkillNotes>
      open: string[]
      selected: string | null
      query: string
      workflows: Shaped<Workflow[]>
      progress: Shaped<Progress>
      view: View
      active: string | null
      mode: Mode
      wfQuery: string
      confirmDelete: string | null
    }
  }
}
