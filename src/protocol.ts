// The panel <-> worker contract, declared once: src/panel.tsx and src/worker.ts both read it.
import type {
  AgentDiscovery,
  ApplyPlanContext,
  ApplyPlanResponse,
  ClientConfig,
  CommitDiffInfo,
  ConsolidateJobView,
  ConsolidateResult,
  ConsolidationActionPlan,
  DeleteNoteResponse,
  DeleteNotesBatchInput,
  DeleteNotesBatchResponse,
  GetNoteInput,
  GetNoteResult,
  GlobalRunTrigger,
  GlobalSettingsInput,
  InstallCliResponse,
  OverviewResponse,
  ProbeModelsResponse,
  ProjectDetailResponse,
  ProjectSettingsInput,
  PromptBlockResponse,
  PurgeTrashBatchInput,
  PurgeTrashBatchResponse,
  PurgeTrashResponse,
  RejectSuggestionResponse,
  RestoreTrashBatchInput,
  RestoreTrashBatchResponse,
  RestoreTrashResponse,
  RollbackResponse,
  RulesResponse,
  RunsOverviewInput,
  RunsOverviewResponse,
  SaveNoteInput,
  SaveNoteResponse,
  SearchNotesInput,
  SearchNotesResponse,
  SweepResponse
} from './model'

export {}
export type { ClientConfig }

declare module 'orca' {
  interface PluginRequests {
    'pm.overview': { input: { projectId?: string } | undefined; output: OverviewResponse }
    'pm.getProject': {
      input: { projectId: string; path?: string; name?: string }
      output: ProjectDetailResponse
    }
    'pm.saveGlobalSettings': { input: GlobalSettingsInput; output: OverviewResponse }
    'pm.saveProjectSettings': {
      input: {
        projectId: string
        path?: string
        name?: string
        patch: ProjectSettingsInput
      }
      output: ProjectDetailResponse
    }
    'pm.saveRules': {
      input: {
        projectId?: string
        path?: string
        name?: string
        globalRules?: string
        projectRules?: string | null
      }
      output: RulesResponse
    }
    'pm.resetRules': {
      input: { projectId?: string; path?: string; name?: string }
      output: RulesResponse
    }
    'pm.setApiKey': { input: { apiKey: string }; output: OverviewResponse }
    'pm.clearApiKey': { output: OverviewResponse }
    'pm.probeModels': {
      input: { baseUrl?: string; apiKey?: string }
      output: ProbeModelsResponse
    }
    'pm.discoverAgents': { output: AgentDiscovery }
    'pm.saveNote': {
      input: {
        projectId: string
        path?: string
        name?: string
        note: SaveNoteInput
      }
      output: SaveNoteResponse
    }
    'pm.deleteNote': {
      input: {
        projectId: string
        path?: string
        name?: string
        slug: string
        reject?: boolean
      }
      output: DeleteNoteResponse
    }
    'pm.deleteNotesBatch': { input: DeleteNotesBatchInput; output: DeleteNotesBatchResponse }
    'pm.restoreTrash': {
      input: {
        projectId: string
        path?: string
        name?: string
        trashId: string
      }
      output: RestoreTrashResponse
    }
    'pm.purgeTrash': {
      input: {
        projectId: string
        path?: string
        name?: string
        trashId: string
      }
      output: PurgeTrashResponse
    }
    'pm.restoreTrashBatch': { input: RestoreTrashBatchInput; output: RestoreTrashBatchResponse }
    'pm.purgeTrashBatch': { input: PurgeTrashBatchInput; output: PurgeTrashBatchResponse }
    'pm.getPromptBlock': {
      input: { projectId: string; path?: string; name?: string; language?: string }
      output: PromptBlockResponse
    }
    'pm.consolidate': {
      input: {
        projectId: string
        path?: string
        name?: string
        dryRun?: boolean
        trigger?: GlobalRunTrigger
        auditExisting?: boolean
      }
      output: ConsolidateResult
    }
    'pm.startConsolidate': {
      input: {
        projectId: string
        path?: string
        name?: string
        dryRun?: boolean
        trigger?: GlobalRunTrigger
        auditExisting?: boolean
      }
      output: ConsolidateJobView
    }
    'pm.getConsolidateJob': {
      input: { projectId: string; path?: string; name?: string; jobId?: string }
      output: ConsolidateJobView | null
    }
    'pm.runs': { input: RunsOverviewInput | undefined; output: RunsOverviewResponse }
    'pm.applyPlan': {
      input: {
        projectId: string
        path?: string
        name?: string
        plan: ConsolidationActionPlan[]
        context?: ApplyPlanContext
      }
      output: ApplyPlanResponse
    }
    'pm.addRejected': {
      input: {
        projectId: string
        path?: string
        name?: string
        title: string
        description?: string
      }
      output: RejectSuggestionResponse
    }
    'pm.commitDiff': {
      input: { projectId: string; sha: string }
      output: CommitDiffInfo
    }
    'pm.rollback': {
      input: { projectId: string; path?: string; name?: string; sha: string }
      output: RollbackResponse
    }
    'pm.sweep': {
      input: { projectId: string; path?: string; name?: string }
      output: SweepResponse
    }
    'pm.removeRejected': {
      input: { projectId: string; path?: string; name?: string; id: string }
      output: ProjectDetailResponse
    }
    'pm.installCli': { output: InstallCliResponse }
    'pm.search': { input: SearchNotesInput; output: SearchNotesResponse }
    'pm.getNote': { input: GetNoteInput; output: GetNoteResult }
  }
  interface PluginPanelEvents {
    'pm.changed': { projectId?: string }
  }
}
