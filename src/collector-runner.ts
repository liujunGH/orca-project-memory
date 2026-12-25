// Runs the incremental collector in a short-lived worker thread so synchronous scans of a large
// local SQLite database never block the plugin's panel RPC loop.
import { Worker } from 'node:worker_threads'
import { fileURLToPath } from 'node:url'
import { collectIncremental } from './collector'
import type { CollectInput } from './collector'
import type { CollectResult } from './model'

const DEFAULT_TIMEOUT_MS = 120_000

const WORKER_SOURCE = `
const { parentPort, workerData } = require('node:worker_threads');
const fs = require('node:fs');
const { stripTypeScriptTypes } = require('node:module');

async function main() {
  let mod;
  try {
    if (typeof stripTypeScriptTypes !== 'function') {
      throw new Error('node:module stripTypeScriptTypes is unavailable');
    }
    process.emitWarning = () => {};
    const source = stripTypeScriptTypes(fs.readFileSync(workerData.collectorPath, 'utf8'), { mode: 'strip' });
    const url = 'data:text/javascript;base64,' + Buffer.from(source, 'utf8').toString('base64');
    mod = await import(url);
  } catch (error) {
    parentPort.postMessage({ ok: false, stage: 'load', error: error && error.stack ? error.stack : String(error) });
    return;
  }
  try {
    const result = await mod.collectIncremental(workerData.input);
    parentPort.postMessage({ ok: true, result });
  } catch (error) {
    parentPort.postMessage({ ok: false, stage: 'run', error: error && error.stack ? error.stack : String(error) });
  }
}

main();
`

export interface IsolatedCollectOptions {
  timeoutMs?: number
  onFallback?: (message: string) => void
}

function workerErrorText(error: unknown): string {
  if (error instanceof Error) return error.stack ?? error.message
  return String(error)
}

export async function collectIncrementalIsolated(
  input: CollectInput,
  options?: IsolatedCollectOptions
): Promise<CollectResult> {
  if (typeof Worker !== 'function') {
    options?.onFallback?.('worker_threads unavailable')
    return collectIncremental(input)
  }

  let collectorPath: string
  try {
    collectorPath = fileURLToPath(new URL('./collector.ts', import.meta.url))
  } catch (error) {
    options?.onFallback?.(workerErrorText(error))
    return collectIncremental(input)
  }

  const timeoutMs =
    typeof options?.timeoutMs === 'number' && Number.isFinite(options.timeoutMs) && options.timeoutMs > 0
      ? Math.trunc(options.timeoutMs)
      : DEFAULT_TIMEOUT_MS

  return new Promise<CollectResult>((resolve, reject) => {
    let settled = false
    let timer: ReturnType<typeof setTimeout> | null = null
    let worker: Worker | null = null

    const finish = (action: () => void): void => {
      if (settled) return
      settled = true
      if (timer) clearTimeout(timer)
      if (worker) void worker.terminate().catch(() => undefined)
      action()
    }

    try {
      worker = new Worker(WORKER_SOURCE, {
        eval: true,
        execArgv: [],
        workerData: { collectorPath, input }
      })
    } catch (error) {
      options?.onFallback?.(workerErrorText(error))
      void collectIncremental(input).then(resolve, reject)
      return
    }

    timer = setTimeout(() => {
      finish(() => reject(new Error(`collector worker timed out after ${timeoutMs}ms`)))
    }, timeoutMs)

    worker.once('message', (message: unknown) => {
      const record =
        message && typeof message === 'object' ? (message as Record<string, unknown>) : null
      if (record && record.ok === true) {
        finish(() => resolve(record.result as CollectResult))
        return
      }
      const errorText =
        record && typeof record.error === 'string' && record.error
          ? record.error
          : 'collector worker failed'
      if (record && record.stage === 'load') {
        finish(() => {
          options?.onFallback?.(errorText)
          void collectIncremental(input).then(resolve, reject)
        })
        return
      }
      finish(() => reject(new Error(errorText)))
    })

    worker.once('error', (error) => {
      finish(() => {
        options?.onFallback?.(workerErrorText(error))
        void collectIncremental(input).then(resolve, reject)
      })
    })

    worker.once('exit', (code) => {
      if (settled) return
      finish(() => {
        options?.onFallback?.(`collector worker exited with code ${code}`)
        void collectIncremental(input).then(resolve, reject)
      })
    })
  })
}
