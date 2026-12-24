import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import { channels, type PlannerApi } from '../shared/types'

function subscribe<T>(channel: string, callback: (event: T) => void) {
  if (typeof callback !== 'function') throw new TypeError('进度回调无效')
  const listener = (_event: IpcRendererEvent, progress: T) => callback(progress)
  ipcRenderer.on(channel, listener)
  return () => { ipcRenderer.removeListener(channel, listener) }
}

const api: PlannerApi = {
  getAppVersion: () => ipcRenderer.invoke(channels.getAppVersion),
  checkForUpdates: () => ipcRenderer.invoke(channels.checkForUpdates),
  downloadUpdate: () => ipcRenderer.invoke(channels.downloadUpdate),
  cancelUpdate: () => ipcRenderer.invoke(channels.cancelUpdate),
  installUpdate: () => ipcRenderer.invoke(channels.installUpdate),
  openUpdatePage: () => ipcRenderer.invoke(channels.openUpdatePage),
  onUpdateProgress: callback => subscribe(channels.onUpdateProgress, callback),
  health: () => ipcRenderer.invoke(channels.health),
  getCurrentSemester: () => ipcRenderer.invoke(channels.getCurrentSemester),
  getDictionaries: () => ipcRenderer.invoke(channels.getDictionaries),
  getBellSchedule: () => ipcRenderer.invoke(channels.getBellSchedule),
  listCourses: () => ipcRenderer.invoke(channels.listCourses),
  listPlans: () => ipcRenderer.invoke(channels.listPlans),
  createPlan: name => ipcRenderer.invoke(channels.createPlan, name),
  createSchedule: (...args) => ipcRenderer.invoke(channels.createSchedule, ...args),
  clonePlan: (id, name) => ipcRenderer.invoke(channels.clonePlan, id, name),
  renamePlan: (id, name) => ipcRenderer.invoke(channels.renamePlan, id, name),
  deletePlan: id => ipcRenderer.invoke(channels.deletePlan, id),
  getPlanItems: id => ipcRenderer.invoke(channels.getPlanItems, id),
  addPlanItem: (id, key, color) => ipcRenderer.invoke(channels.addPlanItem, id, key, color),
  removePlanItem: (id, key) => ipcRenderer.invoke(channels.removePlanItem, id, key),
  exportPlanPng: (id, png) => ipcRenderer.invoke(channels.exportPlanPng, id, png),
  exportPlanJson: id => ipcRenderer.invoke(channels.exportPlanJson, id),
  importPlanJson: () => ipcRenderer.invoke(channels.importPlanJson),
  exportTrainingPlan: (...args) => ipcRenderer.invoke(channels.exportTrainingPlan, ...args),
  getSessionStatus: () => ipcRenderer.invoke(channels.getSessionStatus),
  openLoginWindow: () => ipcRenderer.invoke(channels.openLoginWindow),
  loginWithCookie: rawCookie => ipcRenderer.invoke(channels.loginWithCookie, rawCookie),
  logout: () => ipcRenderer.invoke(channels.logout),
  fetchTrainingPlan: (...args) => ipcRenderer.invoke(channels.fetchTrainingPlan, ...args),
  startSync: (...args) => ipcRenderer.invoke(channels.startSync, ...args),
  cancelSync: () => ipcRenderer.invoke(channels.cancelSync),
  onSyncProgress: callback => subscribe(channels.onSyncProgress, callback)
}

contextBridge.exposeInMainWorld('api', api)
