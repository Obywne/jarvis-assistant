import { contextBridge, ipcRenderer } from "electron"
import type { JarvisEvent } from "../shared/types"

const api = {
  send: (text: string) => ipcRenderer.invoke("jarvis:send", text),
  // Fenetre « Ma voix ».
  voiceWinState: () => ipcRenderer.invoke("jarvis:voicewin:state"),
  voiceWinTry: (voice: unknown) => ipcRenderer.invoke("jarvis:voicewin:try", voice),
  voiceWinEleven: (key?: string) => ipcRenderer.invoke("jarvis:voicewin:eleven", key),
  voiceWinOpen: (url: string) => ipcRenderer.invoke("jarvis:voicewin:open", url),
  // Fenetre d'acces a distance.
  accessState: () => ipcRenderer.invoke("jarvis:access:state"),
  accessLan: () => ipcRenderer.invoke("jarvis:access:lan"),
  accessInstall: () => ipcRenderer.invoke("jarvis:access:install"),
  accessLogin: () => ipcRenderer.invoke("jarvis:access:login"),
  accessOpen: (url: string) => ipcRenderer.invoke("jarvis:access:open", url),
  // Assistant de premier demarrage.
  setupInit: () => ipcRenderer.invoke("jarvis:setup:init"),
  setupVoiceTest: (voice: unknown) => ipcRenderer.invoke("jarvis:setup:voiceTest", voice),
  setupOpen: (url: string) => ipcRenderer.invoke("jarvis:setup:open", url),
  setupSave: (payload: unknown) => ipcRenderer.invoke("jarvis:setup:save", payload),
  setupDiscover: () => ipcRenderer.invoke("jarvis:setup:discover"),
  setupPair: (ask: unknown) => ipcRenderer.invoke("jarvis:setup:pair", ask),
  setupCheck: () => ipcRenderer.invoke("jarvis:setup:check"),
  setupInstall: (options?: unknown) => ipcRenderer.invoke("jarvis:setup:install", options),
  setupLaunch: () => ipcRenderer.invoke("jarvis:setup:launch"),
  onSetupProgress: (callback: (progress: { task: string; message: string; percent: number | null; done?: string }) => void) => {
    const handler = (_event: unknown, payload: { task: string; message: string; percent: number | null; done?: string }) => callback(payload)
    ipcRenderer.on("jarvis:setup:progress", handler)
    return () => ipcRenderer.removeListener("jarvis:setup:progress", handler)
  },
  interrupt: () => ipcRenderer.invoke("jarvis:interrupt"),
  hide: () => ipcRenderer.invoke("jarvis:hide"),
  tts: (text: string) => ipcRenderer.invoke("jarvis:tts", text),
  ptt: (down: boolean) => ipcRenderer.invoke("jarvis:ptt", down),
  voice: (enabled: boolean) => ipcRenderer.invoke("jarvis:voice", enabled),
  speaking: (value: boolean) => ipcRenderer.invoke("jarvis:speaking", value),
  command: (wav: ArrayBuffer | null) => ipcRenderer.invoke("jarvis:command", wav),
  windows: () => ipcRenderer.invoke("jarvis:windows"),
  battery: (level: number, charging: boolean) => ipcRenderer.invoke("jarvis:battery", level, charging),
  alarmSound: () => ipcRenderer.invoke("jarvis:alarmSound"),
  snapshot: () => ipcRenderer.invoke("jarvis:snapshot"),
  saveText: (name: string, content: string) => ipcRenderer.invoke("jarvis:text:save", name, content),
  openText: () => ipcRenderer.invoke("jarvis:text:open"),
  readText: (path: string) => ipcRenderer.invoke("jarvis:text:read", path),
  listDir: (path?: string) => ipcRenderer.invoke("jarvis:fs:list", path),
  run: (command: string) => ipcRenderer.invoke("jarvis:shell:run", command),
  openPath: (path: string) => ipcRenderer.invoke("jarvis:shell:open", path),
  openExternal: (url: string) => ipcRenderer.invoke("jarvis:openExternal", url),
  voiceGet: () => ipcRenderer.invoke("jarvis:voice:get"),
  voiceSet: (patch: unknown) => ipcRenderer.invoke("jarvis:voice:set", patch),
  fixShot: () => ipcRenderer.invoke("jarvis:fix:shot"),
  sentinelShot: (jpeg: ArrayBuffer, note?: string) => ipcRenderer.invoke("jarvis:sentinel:shot", jpeg, note),
  faceModel: (name: string) => ipcRenderer.invoke("jarvis:face:model", name),
  faceLoad: () => ipcRenderer.invoke("jarvis:face:load"),
  faceSave: (descriptors: number[][]) => ipcRenderer.invoke("jarvis:face:save", descriptors),
  faceWelcome: () => ipcRenderer.invoke("jarvis:face:welcome"),
  forgeCreate: (image: ArrayBuffer | null, text: string) => ipcRenderer.invoke("jarvis:forge:create", image, text),
  forgeFile: (id: string, source?: boolean) => ipcRenderer.invoke("jarvis:forge:file", id, source),
  forgeSave: (id: string) => ipcRenderer.invoke("jarvis:forge:save", id),
  forgeReveal: (id: string) => ipcRenderer.invoke("jarvis:forge:reveal", id),
  onEvent: (callback: (event: JarvisEvent) => void) => {
    const handler = (_event: unknown, payload: JarvisEvent) => callback(payload)
    ipcRenderer.on("jarvis:event", handler)
    return () => ipcRenderer.removeListener("jarvis:event", handler)
  }
}

contextBridge.exposeInMainWorld("jarvis", api)
