import { contextBridge, ipcRenderer } from 'electron'
contextBridge.exposeInMainWorld('medusa', {
  send: async (op: string, data?: unknown) => {
    const res = await ipcRenderer.invoke('medusa', op, data)
    if (res.error) throw Error(res.error)
    return res.value
  },
  listen: (key: string, fn: (value: unknown) => void) => {
    if (['state', 'page'].includes(key)) ipcRenderer.on(key, (_, v) => fn(v))
  },
})
