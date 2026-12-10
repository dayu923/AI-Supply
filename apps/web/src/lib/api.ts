export class ApiError extends Error {
    readonly code: number
    constructor(message: string, code: number) {
        super(message)
        this.code = code
    }
}

export type Page<T> = { list: T[]; total: number; count?: number }
export type AnnouncementResponse = { announcement: { title: string; content: string; contentMarkup?: string | null; enabled: boolean; version: string } | null }
export type Order = {
    id: string
    name: string
    race?: string
    quantity: number
    total: string
    refundedAmount?: string
    refundedQuantity?: number
    currency: string
    paymentId?: string
    paymentProvider?: 'sandbox' | 'alipay' | null
    paymentClosed?: boolean
    checkoutAvailable: boolean
    expiresAt: string
    status: 'AWAITING_PAYMENT' | 'PAID' | 'RECONCILING' | 'DELIVERED' | 'REVIEW' | 'REFUNDED'
}

export async function request<T>(path: string, body?: object, key?: string, signal?: AbortSignal): Promise<T> {
    const multipart = body instanceof FormData
    const response = await fetch('/api/v1' + path, {
        credentials: 'same-origin',
        ...(signal && { signal }),
        ...(body === undefined
            ? {}
            : {
                  method: 'POST',
                  headers: { ...(!multipart && { 'Content-Type': 'application/json' }), ...(key ? { 'Idempotency-Key': key } : {}) },
                  body: multipart ? body : JSON.stringify(body)
              })
    })
    const data = await response.json().catch(() => null)
    if (!response.ok || data === null) throw new ApiError(typeof data?.message === 'string' ? data.message : 'Request failed', response.status)
    return data as T
}
