import { runRequest, type WorkerNetworkResponse, type WorkerRequest } from './runtime'

const worker = globalThis as typeof globalThis & {
  onmessage: ((event: MessageEvent<WorkerRequest | { networkReply: { id: number; result: WorkerNetworkResponse; error?: string } }>) => void) | null
  postMessage(message: unknown): void
}
let running = false
let requestId = 0
const pending = new Map<number, { resolve: (result: WorkerNetworkResponse) => void; reject: (error: Error) => void }>()
worker.onmessage = (event) => {
  if ('networkReply' in event.data) {
    const reply = event.data.networkReply
    const request = pending.get(reply.id)
    if (!request) return
    pending.delete(reply.id)
    if (reply.error) request.reject(new Error(reply.error))
    else request.resolve(reply.result)
    return
  }
  if (running) return
  running = true
  const network = event.data.allowNetwork === true ? (request: Record<string, unknown>) => {
    if (requestId >= 8) throw new Error('Sandbox HTTP request limit reached')
    const id = ++requestId
    return new Promise<WorkerNetworkResponse>((resolve, reject) => {
      pending.set(id, { resolve, reject })
      worker.postMessage({ networkRequest: { ...request, id } })
    })
  } : undefined
  void runRequest(event.data, network).then((response) => worker.postMessage(response))
}
