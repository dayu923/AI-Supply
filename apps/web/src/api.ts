import axios, { type AxiosRequestConfig } from 'axios'

export class ApiError extends Error {
  code?: number
  constructor(message: string, code?: number) { super(message); this.code = code }
}

export const client = axios.create({ baseURL: '/', withCredentials: true, headers: { 'X-Requested-With': 'XMLHttpRequest' } })
let csrfPromise: Promise<string> | undefined

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function list(value: unknown): value is unknown[] { return Array.isArray(value) }
function payment(value: unknown): value is PaymentMethod { return record(value) && typeof value.id === 'number' && typeof value.name === 'string' }
function payments(value: unknown): value is PaymentMethod[] { return list(value) && value.every(payment) }
function page(value: unknown): value is Page<unknown> { return record(value) && list(value.list) && typeof value.total === 'number' }
function countList(value: unknown): value is CountList { return record(value) && list(value.list) && typeof value.count === 'number' }

export function unwrap<T>(body: unknown, valid: (data: unknown) => data is T, successCode = 200): T {
  if (!record(body) || typeof body.code !== 'number') throw new ApiError('Invalid server response')
  if (body.code !== successCode) throw new ApiError(typeof body.msg === 'string' ? body.msg : typeof body.message === 'string' ? body.message : 'Request failed', body.code)
  if (!valid(body.data)) throw new ApiError('Invalid server response')
  return body.data
}

async function csrfToken() {
  if (!csrfPromise) {
    const pending = (async () => {
    const token = document.querySelector<HTMLMetaElement>('meta[name="csrf-token"]')?.content
    if (token) return token
    // The existing member page provides the session-bound token used by protected APIs.
    const response = await fetch('/user/dashboard/index', { credentials: 'same-origin' })
    if (!response.ok) throw new ApiError('Sign in to access your account', 401)
    const content = new DOMParser().parseFromString(await response.text(), 'text/html').querySelector<HTMLMetaElement>('meta[name="csrf-token"]')?.content
    if (!content) throw new ApiError('Sign in to access your account', 401)
    return content
    })().catch(error => { if (csrfPromise === pending) csrfPromise = undefined; throw error })
    csrfPromise = pending
  }
  return csrfPromise
}

export function clearSessionToken() { csrfPromise = undefined }

export async function siteRequest<T>(config: AxiosRequestConfig, parse: (body: unknown) => T, protectedCall = false): Promise<T> {
  try {
    const token = protectedCall ? await csrfToken() : await csrfPromise?.catch(() => undefined)
    const headers = token ? { ...config.headers, 'X-CSRF-Token': token } : config.headers
    const { data } = await client.request<unknown>({ ...config, headers })
    return parse(data)
  }
  catch (error) {
    if (csrfPromise && ((error instanceof ApiError && [0, 401, 419].includes(error.code ?? -1)) || (axios.isAxiosError(error) && [401, 419].includes(error.response?.status ?? -1)))) clearSessionToken()
    throw error
  }
}

function data<T>(config: AxiosRequestConfig, valid: (value: unknown) => value is T, protectedCall = false) {
  return siteRequest(config, body => unwrap(body, valid), protectedCall)
}

function form(fields: Record<string, string | number | undefined>) {
  const body = new URLSearchParams()
  for (const [key, value] of Object.entries(fields)) if (value !== undefined) body.set(key, String(value))
  return body
}

function post<T>(url: string, fields: Record<string, string | number | undefined> | undefined, valid: (value: unknown) => value is T, protectedCall = false) {
  return data({ method: 'POST', url, data: fields ? form(fields) : undefined }, valid, protectedCall)
}

export type PaymentMethod = { id: number; name: string; icon?: string; handle?: string }
export type Page<T> = { list: T[]; total: number; count?: number }
export type CountList = { count: number; list: unknown[] }
export type Stock = { stock: string; stock_raw: number; stock_state: number; reservation_enabled: boolean; manual_delivery: number }
export type Valuation = { price: string }
export type CaptchaAction = 'login' | 'emailRegisterCaptcha'
export type Challenge = { token: string; background: string; piece: string; width: number; height: number; piece_width: number; piece_top: number; expires_in: number }
export type CaptchaAnswer = { action: CaptchaAction; captcha_challenge: string; captcha_offset: number; captcha_elapsed: number }
export type CaptchaProof = { captcha_proof: string; action: string; expires_in: number }
export type LoginResult = { emailRequired: false } | { emailRequired: true; challenge: string; email: string }
export type Order = { trade_no: string; amount: number; create_time: string; status: number; commodity?: { name: string } }
export type AfterSale = { trade_no: string; notice: string; email_notice: string; is_guest_order: boolean; can_apply: boolean; reason: string }
export type Device = { id: string; ip: string; user_agent: string; issued_at: number; last_seen_at: number; expires_at: number; current: boolean }
export type Operation = { id: number; content: string; create_time: string }
export type TranslationSettings = { enabled: boolean; languages: string[]; timeout: number; cache_days: number }
export type IpResult = { ip: string; ip_version: number; country: string; province: string; city: string; isp: string; country_code: string }

const isStock = (x: unknown): x is Stock => record(x) && typeof x.stock === 'string' && typeof x.stock_raw === 'number'
const isValuation = (x: unknown): x is Valuation => record(x) && typeof x.price === 'string'
const isChallenge = (x: unknown): x is Challenge => record(x) && typeof x.token === 'string' && typeof x.background === 'string' && /^data:image\/(?:png|jpeg|webp);base64,/.test(x.background) && typeof x.piece === 'string' && /^data:image\/(?:png|jpeg|webp);base64,/.test(x.piece) && typeof x.width === 'number' && x.width > 0 && typeof x.height === 'number' && x.height > 0 && typeof x.piece_width === 'number' && x.piece_width > 0 && x.piece_width <= x.width && typeof x.piece_top === 'number' && x.piece_top >= 0 && x.piece_top < x.height
const isProof = (x: unknown): x is CaptchaProof => record(x) && typeof x.captcha_proof === 'string'
const isAfterSale = (x: unknown): x is AfterSale => record(x) && typeof x.trade_no === 'string' && typeof x.notice === 'string' && typeof x.email_notice === 'string' && typeof x.is_guest_order === 'boolean' && typeof x.can_apply === 'boolean' && typeof x.reason === 'string'
const isDevices = (x: unknown): x is { list: Device[] } => record(x) && list(x.list) && x.list.every(item => record(item) && typeof item.id === 'string' && typeof item.ip === 'string' && typeof item.current === 'boolean')
const isOperations = (x: unknown): x is Page<Operation> => page(x) && x.list.every(item => record(item) && typeof item.id === 'number' && typeof item.content === 'string' && typeof item.create_time === 'string')
const isSettings = (x: unknown): x is TranslationSettings => record(x) && typeof x.enabled === 'boolean' && list(x.languages) && x.languages.every(item => typeof item === 'string')
const isIp = (x: unknown): x is IpResult => record(x) && typeof x.ip === 'string' && typeof x.country === 'string' && typeof x.city === 'string'
const isOrderPage = (x: unknown): x is Page<Order> => page(x) && x.list.every(item => record(item) && typeof item.trade_no === 'string' && typeof item.amount === 'number' && typeof item.create_time === 'string' && typeof item.status === 'number')
const safeOrderPage = ({ list: orders, total }: Page<Order>): Page<Order> => ({ total, list: orders.map(order => ({ trade_no: order.trade_no, amount: order.amount, create_time: order.create_time, status: order.status, ...(record(order.commodity) && typeof order.commodity.name === 'string' ? { commodity: { name: order.commodity.name } } : {}) })) })
// shortcut: item schemas for these lists are undocumented, show counts until the contracts are defined.
const safePage = ({ list: items, total, count }: Page<unknown>): Page<null> => ({ total, ...(typeof count === 'number' ? { count } : {}), list: items.map(() => null) })
const safeCountList = ({ count, list: items }: CountList): CountList => ({ count, list: items.map(() => null) })

export const getStock = (itemId: number, num: number, contact: string, race: string) => post('/user/api/index/stock', { contact, num, item_id: itemId, race }, isStock)
export const getValuation = (itemId: number, num: number, contact: string, race: string) => post('/user/api/index/valuation', { contact, num, item_id: itemId, race }, isValuation)
export const getItemPayments = (itemId: number) => data({ method: 'POST', url: '/user/api/index/pay', params: { itemId } }, payments)

export const getChallenge = (action: CaptchaAction) => data({ method: 'GET', url: '/user/captcha/slider', params: { action, _: Date.now() } }, isChallenge)
export const verifyChallenge = (answer: CaptchaAnswer) => post('/user/captcha/verify', answer, isProof)
export const sendRegistrationCode = (email: string, answer: CaptchaAnswer, proof: string) => post('/user/api/authentication/emailRegisterCaptcha', { captcha_challenge: answer.captcha_challenge, captcha_offset: answer.captcha_offset, captcha_elapsed: answer.captcha_elapsed, captcha_proof: proof, email }, list)
export const register = (username: string, password: string, email: string, emailCaptcha: string) => post('/user/api/authentication/register', { username, password, email, email_captcha: emailCaptcha }, list)
function loginResponse(body: unknown): LoginResult {
  if (!record(body) || typeof body.code !== 'number') throw new ApiError('Invalid server response')
  if (body.code === 202) {
    const details = body.data
    if (!record(details) || details.emailRequired !== true || typeof details.challenge !== 'string' || !details.challenge || typeof details.email !== 'string') throw new ApiError('Invalid server response')
    return { emailRequired: true, challenge: details.challenge, email: details.email }
  }
  if (body.code !== 200) throw new ApiError(typeof body.msg === 'string' ? body.msg : 'Request failed', body.code)
  return { emailRequired: false }
}
function refreshSession() {
  clearSessionToken()
  void csrfToken().catch(() => undefined)
}
export const login = async (username: string, password: string, answer: CaptchaAnswer, proof: string, remember: boolean): Promise<LoginResult> => {
  const result = await siteRequest({ method: 'POST', url: '/user/api/authentication/login', data: form({ username, password, remember: remember ? 1 : undefined, captcha_challenge: answer.captcha_challenge, captcha_offset: answer.captcha_offset, captcha_elapsed: answer.captcha_elapsed, captcha_proof: proof }) }, loginResponse)
  if (!result.emailRequired) refreshSession()
  return result
}
export const verifyLoginEmail = async (challenge: string, code: string) => {
  await data({ method: 'POST', url: '/user/api/authentication/loginVerify', data: form({ challenge, email_code: code }) }, (value): value is object | null | undefined => value == null || typeof value === 'object')
  refreshSession()
}

export const queryOrders = (keywords: string, pageNumber = 1) => post('/user/api/index/query', { keywords, page: pageNumber, limit: 10 }, isOrderPage).then(safeOrderPage)
export const getPurchaseRecords = (pageNumber = 1) => post('/user/api/purchaseRecord/data', { offset: (pageNumber - 1) * 10, limit: 10, page: pageNumber }, isOrderPage, true).then(safeOrderPage)
export const getAfterSale = (tradeNo: string, guestPassword = '') => post('/user/api/afterSale/context', { trade_no: tradeNo, guest_password: guestPassword }, isAfterSale).then(({ trade_no, notice, email_notice, is_guest_order, can_apply, reason }) => ({ trade_no, notice, email_notice, is_guest_order, can_apply, reason }))
export const getBills = (pageNumber = 1) => post('/user/api/bill/data', { offset: (pageNumber - 1) * 10, limit: 10, page: pageNumber }, page, true).then(safePage)
export const getReservations = (pageNumber = 1) => post('/user/api/reservation/data', { offset: (pageNumber - 1) * 10, limit: 10, page: pageNumber }, page, true).then(safePage)
export const getGroupBuys = () => data({ method: 'GET', url: '/user/api/groupBuy/mine' }, list, true).then(items => items.map(() => null))
export const getRechargePayments = () => post('/user/api/recharge/pay', undefined, payments, true)

export const getPublicMessages = () => data({ method: 'GET', url: '/user/api/publicMessage/popup' }, countList).then(safeCountList)
export const getMessages = (pageNumber = 1, keyword = '', status: 0 | 1 = 0) => post('/user/api/message/data', { page: pageNumber, limit: 10, keyword, 'equal-status': status }, page, true).then(safePage)
export const getRecentMessages = () => post('/user/api/message/recent', undefined, countList, true).then(safeCountList)
export const getPopupMessages = () => post('/user/api/message/popup', undefined, countList, true).then(safeCountList)
export const getForcedMessages = () => post('/user/api/message/forced', undefined, countList, true).then(safeCountList)

export const getDevices = () => post('/user/api/accountSecurity/devices', undefined, isDevices, true)
export const getOperationLog = (pageNumber = 1) => post('/user/api/operationLog/data', { offset: (pageNumber - 1) * 10, limit: 10, page: pageNumber }, isOperations, true).then(({ list: operations, total }) => ({ total, list: operations.map(({ id, content, create_time }) => ({ id, content, create_time })) }))
export const getTranslationSettings = () => data({ method: 'GET', url: '/user/api/translation/settings' }, isSettings).then(({ enabled, languages, timeout, cache_days }) => ({ enabled, languages, timeout, cache_days }))

export async function lookupIp(ip: string) {
  const { data: body } = await axios.get<unknown>('https://ip.api.xqd.cn/api/public/ip-query', { params: { ip } })
  return unwrap(body, isIp, 0)
}
