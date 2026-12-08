const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('pet', {
  init: () => ipcRenderer.invoke('pet:init'),
  ready: () => ipcRenderer.send('pet:ready'),
  onUpdate: callback => { ipcRenderer.on('pet:update', (_event, data) => callback(data)); },
  onQuote: callback => { ipcRenderer.on('pet:quote', (_event, quote) => callback(quote)); },
  onChime: callback => ipcRenderer.on('pet:chime', (_event, scene) => callback(scene)),
  onCursor: callback => { ipcRenderer.on('pet:cursor', (_event, point) => callback(point)); },
  onRingLayout: callback => { ipcRenderer.on('pet:ring-layout', (_event, center) => callback(center)); },
  onDismissReport: callback => { ipcRenderer.on('pet:dismiss-report', () => callback()); },
  onMeasure: callback => { ipcRenderer.on('pet:measure', () => callback()); },
  setHitRegions: rects => ipcRenderer.send('pet:hit-regions', rects),
  toyNear: manual => ipcRenderer.send('pet:toy-near', manual),
  putToyAway: () => ipcRenderer.send('pet:toy-away'),
  openReport: () => ipcRenderer.send('pet:report-open'),
  reportQuota: () => ipcRenderer.send('pet:report-quota'),
  oneShotEnded: token => ipcRenderer.send('pet:one-shot-ended', token),
  headpat: () => ipcRenderer.send('pet:headpat'),
  startDrag: point => ipcRenderer.send('pet:drag-start', point),
  moveDrag: point => ipcRenderer.send('pet:drag-move', point),
  finishDrag: point => ipcRenderer.invoke('pet:drag-end', point),
  cancelDrag: () => ipcRenderer.send('pet:drag-cancel'),
  menu: () => ipcRenderer.send('pet:menu')
});
