import { contextBridge, ipcRenderer } from 'electron'
contextBridge.exposeInMainWorld('medusa', {
  send: async (op: string, data?: unknown) => {
    const res = await ipcRenderer.invoke('medusa', op, data)
    if (res.error) throw Error(res.error)
    return res.value
  },
  listen: (key: string, fn: (value: unknown) => void) => {
    if (!['state', 'page', 'remote-pair', 'update', 'hear', 'pool-change'].includes(key)) return () => {}
    const handler = (_: unknown, v: unknown) => fn(v)
    ipcRenderer.on(key, handler)
    return () => ipcRenderer.removeListener(key, handler)
  },
})
