const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  storageGet:     ()          => ipcRenderer.invoke('storage-get'),
  storageSet:     (entries)   => ipcRenderer.invoke('storage-set', entries),
  settingsGet:    ()          => ipcRenderer.invoke('settings-get'),
  settingsSet:    (s)         => ipcRenderer.invoke('settings-set', s),
  importJSON:     ()          => ipcRenderer.invoke('import-json'),
  exportCSV:      (csv)       => ipcRenderer.invoke('export-csv', csv),
  exportBackup:   ()          => ipcRenderer.invoke('export-backup'),
  importBackup:   ()          => ipcRenderer.invoke('import-backup'),
  openDataFolder:   ()          => ipcRenderer.invoke('open-data-folder'),
  tradingPlanGet:   ()          => ipcRenderer.invoke('trading-plan-get'),
  tradingPlanSet:   (data)      => ipcRenderer.invoke('trading-plan-set', data),
  isElectron:       true,
  aiCall:           (params) => ipcRenderer.invoke('ai-call', params),
  printPDF:         (html)   => ipcRenderer.invoke('print-pdf', html),
  openExternal:     (url)    => ipcRenderer.invoke('open-external', url),
  capitalSession:   (params) => ipcRenderer.invoke('capital-session', params),
  capitalCandles:   (params) => ipcRenderer.invoke('capital-candles', params),
  candleCacheGet:   ()       => ipcRenderer.invoke('candle-cache-get'),
  candleCacheSet:   (cache)  => ipcRenderer.invoke('candle-cache-set', cache),
  fetchCandlesForDay: (params) => ipcRenderer.invoke('fetch-candles-for-day', params),
  // Self-update (checks this app's public GitHub releases only)
  updateGetStatus:  ()       => ipcRenderer.invoke('update-get-status'),
  updateCheck:      ()       => ipcRenderer.invoke('update-check'),
  updateInstall:    ()       => ipcRenderer.invoke('update-install'),
  onUpdateStatus:   (cb)     => { const h = (_, p) => cb(p); ipcRenderer.on('update-status', h); return () => ipcRenderer.removeListener('update-status', h); },
});
