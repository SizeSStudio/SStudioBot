// A sandboxed preload has to be CommonJS. The whole bridge (07): the page can ask for the public key and a signature,
// hand over a pairing code, keep its pairing, open a link, or hand agent HTML bytes to the system browser. The private
// key never comes across.
const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('sbot', {
  device: {
    publicKey: () => ipcRenderer.invoke('device.publicKey'),
    sign: (handshakeHash, challenge, purpose) => ipcRenderer.invoke('device.sign', String(handshakeHash), String(challenge), String(purpose)),
  },
  pair: {
    accept: (link) => ipcRenderer.invoke('pair.accept', String(link)),
    pending: () => ipcRenderer.invoke('pair.pending'),
    cancel: () => ipcRenderer.invoke('pair.cancel'),
    save: (p) => ipcRenderer.invoke('pair.save', { hub_pk: String(p.hub_pk), relay: String(p.relay), device_id: String(p.device_id), role: String(p.role) }),
    current: () => ipcRenderer.invoke('pair.current'),
    forget: () => ipcRenderer.invoke('pair.forget'),
    // a sstudiobot://pair link from the OS: main keeps it until the page takes it
    onLink: (cb) => {
      const take = () => ipcRenderer.invoke('pair.takeLink').then((l) => { if (l) cb(String(l)) })
      ipcRenderer.on('pair.link', take)
      void take()
    },
  },
  link: { open: (url) => ipcRenderer.invoke('link.open', String(url)) },
  html: { open: (sha, bytes) => ipcRenderer.invoke('html.open', String(sha), bytes) },
  bootstrap: {
    preflight: (target) => ipcRenderer.invoke('bootstrap.preflight', { host: String(target?.host ?? '') }),
    initialize: (target, confirmation) => ipcRenderer.invoke('bootstrap.initialize', { host: String(target?.host ?? '') }, String(confirmation ?? '')),
    provision: (target, confirmation) => ipcRenderer.invoke('bootstrap.provision', { host: String(target?.host ?? '') }, String(confirmation ?? '')),
    connectExisting: (target) => ipcRenderer.invoke('bootstrap.connectExisting', { host: String(target?.host ?? '') }),
    tunnelStatus: () => ipcRenderer.invoke('bootstrap.tunnelStatus'),
    onProgress: (cb) => {
      const fn = (_e, step) => cb(String(step))
      ipcRenderer.on('bootstrap.progress', fn)
      return () => ipcRenderer.removeListener('bootstrap.progress', fn)
    },
  },
  updater: {
    state: () => ipcRenderer.invoke('updater.state'),
    check: () => ipcRenderer.invoke('updater.check'),
    download: () => ipcRenderer.invoke('updater.download'),
    onStatus: (cb) => {
      const fn = (_e, st) => cb(st)
      ipcRenderer.on('updater.status', fn)
      return () => ipcRenderer.removeListener('updater.status', fn)
    },
  },
})
