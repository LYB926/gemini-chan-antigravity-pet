const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('pet', {
  init: () => ipcRenderer.invoke('pet:init'),
  onUpdate: callback => { ipcRenderer.on('pet:update', (_event, data) => callback(data)); },
  onQuote: callback => { ipcRenderer.on('pet:quote', (_event, quote, requested) => callback(quote, requested)); },
  onChime: callback => ipcRenderer.on('pet:chime', () => callback()),
  onMeasure: callback => { ipcRenderer.on('pet:measure', () => callback()); },
  setHitRegions: rects => ipcRenderer.send('pet:hit-regions', rects),
  nextQuote: () => ipcRenderer.send('pet:next-quote'),
  ambientQuote: () => ipcRenderer.send('pet:ambient-quote'),
  reportQuota: () => ipcRenderer.send('pet:report-quota'),
  headpat: () => ipcRenderer.send('pet:headpat'),
  startDrag: () => ipcRenderer.send('pet:drag-start'),
  moveDrag: () => ipcRenderer.send('pet:drag-move'),
  finishDrag: () => ipcRenderer.invoke('pet:drag-end'),
  cancelDrag: () => ipcRenderer.send('pet:drag-cancel'),
  menu: () => ipcRenderer.send('pet:menu')
});
